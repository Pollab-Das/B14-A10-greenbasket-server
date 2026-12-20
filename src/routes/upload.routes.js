import { Router } from "express";
// upload is used by register (unauth) and profile (auth)
import { env } from "../config/env.js";
import { rateLimit } from "../middleware/rateLimit.middleware.js";
import { fetchWithTimeout } from "../utils/http.js";

const router = Router();
const uploadLimiter = rateLimit({ windowMs: 60_000, max: 10, key: "upload" });
router.use(uploadLimiter);

/**
 * Proxies base64 image uploads to ImgBB so IMGBB_KEY stays strictly server-side.
 */
router.post("/", async (req, res, next) => {
  try {
    if (!env.imgbbKey) {
      return res.status(503).json({
        error: "ImgBB upload is not configured (set IMGBB_KEY in server/.env).",
      });
    }
    const raw = String(req.body?.image || "");
    if (!raw) {
      return res.status(400).json({ error: "Image payload is required." });
    }
    const base64 = raw.includes(",") ? raw.split(",")[1] : raw;
    const form = new URLSearchParams({ image: base64 });
    const r = await fetchWithTimeout(
      `https://api.imgbb.com/1/upload?key=${encodeURIComponent(env.imgbbKey)}`,
      { method: "POST", body: form },
      15000
    );
    const j = await r.json();
    if (!r.ok || !j?.data?.url) {
      return res.status(502).json({ error: "Image upload failed on ImgBB." });
    }
    return res.json({ url: j.data.url });
  } catch (err) {
    return next(err);
  }
});

export default router;
