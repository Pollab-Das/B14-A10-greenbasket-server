import { Router } from "express";
import { listProductsWithMeta } from "../services/catalog.service.js";
import { env } from "../config/env.js";
import { rateLimit } from "../middleware/rateLimit.middleware.js";
import { fetchWithTimeout } from "../utils/http.js";

const router = Router();
const aiLimiter = rateLimit({ windowMs: 60_000, max: 15, key: "ai" });
router.use(aiLimiter);

function localAssistant(message, products) {
  const q = message.toLowerCase();
  const inStock = products.filter((p) => p.stock > 0);
  const find = (...words) =>
    words
      .map((w) => inStock.find((p) => p.name.toLowerCase().includes(w)))
      .filter(Boolean);
  const list = (ps) =>
    ps
      .map((p) => `• ${p.name} — ${p.unit}, ৳${p.discountPrice ?? p.price} at ${p.storeName}`)
      .join("\n");
  const reply = (answer, ps) => ({ answer, productIds: ps.map((p) => p.id) });

  const wanted = products.find(
    (p) => q.includes(p.name.toLowerCase().split(" ").slice(-1)[0]) && p.stock === 0
  );
  if (wanted && /mango|out of stock|unavailable|alternative|instead|replace/.test(q)) {
    const alts = inStock.filter((p) => p.category === wanted.category).slice(0, 4);
    return reply(
      `${wanted.name} has sold out — the season is short.\n\nClosest swaps on the shelf today:\n${list(alts)}`,
      alts
    );
  }
  if (/biryani|polao|pulao|kacchi/.test(q)) {
    const ps = find("chinigura", "country chicken", "potatoes", "lemons", "eggs");
    return reply(
      `For a proper polao or biryani for four, start here:\n\n${list(ps)}\n\nRule of thumb: 500 g of Chinigura feeds four generously, and 1 kg of country chicken suits the same pot.`,
      ps
    );
  }
  if (/breakfast|morning|nashta/.test(q)) {
    const ps = find("eggs", "sourdough", "avocado", "coffee", "greek yogurt");
    return reply(`A breakfast basket that lasts the week:\n\n${list(ps)}`, ps);
  }
  if (/salad|healthy|diet|protein|weight|gym/.test(q)) {
    const ps = find("spinach", "avocado", "salmon", "greek yogurt", "almonds", "lemons");
    return reply(`Here's a high-protein basket:\n\n${list(ps)}`, ps);
  }
  if (/weekly|week|list|essentials|bazaa?r/.test(q)) {
    const ps = find("eggs", "milk", "tomatoes", "potatoes", "bananas", "country chicken", "wholemeal");
    const total = ps.reduce((a, p) => a + (p.discountPrice ?? p.price), 0);
    return reply(
      `A sensible weekly shop for a household of three or four:\n\n${list(ps)}\n\nThat's about ৳${total.toLocaleString()} before delivery. Apply FRESH10 for 10% off over ৳500.`,
      ps
    );
  }
  if (/cheap|budget|offer|discount|deal|save|coupon/.test(q)) {
    const ps = [...inStock]
      .filter((p) => p.discountPrice)
      .sort(
        (a, b) =>
          (b.price - b.discountPrice) / b.price -
          (a.price - a.discountPrice) / a.price
      )
      .slice(0, 5);
    return reply(
      `Deepest genuine discounts right now:\n\n${ps
        .map(
          (p) =>
            `• ${p.name} — ৳${p.discountPrice} instead of ৳${p.price} (${Math.round(
              ((p.price - p.discountPrice) / p.price) * 100
            )}% off)`
        )
        .join("\n")}\n\nTry FRESH10 (10% over ৳500) or BASKET15 (15% over ৳1,500).`,
      ps
    );
  }
  const words = q.replace(/[^a-z ]/g, "").split(/\s+/).filter((w) => w.length > 3);
  const matches = inStock
    .filter((p) =>
      words.some((w) => `${p.name} ${p.category} ${p.description}`.toLowerCase().includes(w))
    )
    .slice(0, 5);
  if (matches.length) {
    return reply(`Here's what I found on the shelves:\n\n${list(matches)}`, matches);
  }
  const popular = [...inStock].sort((a, b) => b.sold - a.sold).slice(0, 4);
  return reply(
    `I'm Basket, your grocery assistant. Ask for weekly lists, meal plans, unit sizes, or swaps for out-of-stock items.\n\nPopular this week:\n${list(popular)}`,
    popular
  );
}

router.post("/", async (req, res, next) => {
  try {
    const { message = "", history = [] } = req.body || {};
    const products = await listProductsWithMeta();
    const catalogue = products
      .map(
        (p) =>
          `#${p.id} ${p.name} (${p.category}, ${p.unit}, ৳${
            p.discountPrice ?? p.price
          }${p.discountPrice ? ` was ৳${p.price}` : ""}, ${
            p.stock ? `${p.stock} in stock` : "OUT OF STOCK"
          }, from ${p.storeName})`
      )
      .join("\n");
    const system = `You are Basket, the friendly grocery assistant for GreenBasket, a Dhaka grocery marketplace.
Always recommend real products from this catalogue and reference them as [id:NUMBER]:
${catalogue}
Delivery is ৳60 per store and free over ৳1,500 per store. Coupon FRESH10 gives 10% off over ৳500.
Keep answers warm, practical and under 180 words.`;

    if (env.geminiApiKey) {
      try {
        const r = await fetchWithTimeout(
          `https://generativelanguage.googleapis.com/v1beta/models/${env.geminiModel}:generateContent`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-goog-api-key": env.geminiApiKey,
            },
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: system }] },
              contents: [
                ...history.slice(-6).map((h) => ({
                  role: h.role === "ai" ? "model" : "user",
                  parts: [{ text: h.text }],
                })),
                { role: "user", parts: [{ text: String(message) }] },
              ],
              generationConfig: { temperature: 0.7, maxOutputTokens: 600 },
            }),
          },
          12000
        );
        if (r.status === 429) {
          return res.status(429).json({ error: "AI assistant is busy. Please try again shortly.", retryAfter: 30 });
        }
        if (r.ok) {
          const j = await r.json();
          const raw =
            j.candidates?.[0]?.content?.parts?.map((p) => p.text).join("") || "";
          if (raw) {
            const ids = [...raw.matchAll(/\[id:(\d+)\]/g)].map((m) => Number(m[1]));
            return res.json({
              answer: raw.replace(/\[id:\d+\]/g, "").trim(),
              productIds: [...new Set(ids)].slice(0, 6),
              source: "gemini",
            });
          }
        }
      } catch {
        // Fallback to local assistant below
      }
    }

    return res.json({
      ...localAssistant(String(message), products),
      source: "catalogue",
    });
  } catch (err) {
    return next(err);
  }
});

export default router;
