import crypto from "crypto";
import mongoose from "mongoose";
import { Router } from "express";
import {
  Order,
  Transaction,
  CartItem,
  Coupon,
  Product,
  nextId,
} from "../models/index.js";
import { canAccessStore, requireAuth } from "../middleware/auth.middleware.js";
import { rateLimit } from "../middleware/rateLimit.middleware.js";
import { env } from "../config/env.js";
import { uid } from "../utils/auth.js";
import { fetchWithTimeout } from "../utils/http.js";

const router = Router();
const paymentLimiter = rateLimit({ windowMs: 60_000, max: 20, key: "payment" });
const STRIPE_STATUSES = new Set(["Pending", "Confirmed", "Processing", "Ready for Delivery", "Out for Delivery", "Delivered", "Cancelled"]);
const STATUS_ALIASES = new Map([
  ["pending", "Pending"],
  ["confirm", "Confirmed"],
  ["confirmed", "Confirmed"],
  ["processing", "Processing"],
  ["ready for delivery", "Ready for Delivery"],
  ["out for delivery", "Out for Delivery"],
  ["delivered", "Delivered"],
  ["cancel", "Cancelled"],
  ["cancelled", "Cancelled"],
]);
const normalizeStatus = (v) => STATUS_ALIASES.get(String(v || "").trim().toLowerCase()) || "";
let stripeEventsIndexPromise = null;

async function validateCoupon(code, subtotal) {
  if (!code) return { discount: 0, coupon: null };
  const c = await Coupon.findOne({ code: String(code).toUpperCase().trim() }).lean();
  if (!c || !c.active) throw new Error("That coupon code isn't valid.");
  if (new Date(c.expires) < new Date()) throw new Error("That coupon has expired.");
  if (c.used >= c.usageLimit) throw new Error("That coupon has reached its usage limit.");
  if (subtotal < c.minOrder) {
    throw new Error(`${c.code} needs an order of at least ৳${c.minOrder}.`);
  }
  return {
    discount: Math.min(c.maxDiscount, Math.round((subtotal * c.percent) / 100)),
    coupon: c,
  };
}

async function finalisePaymentGroup(group) {
  const rows = await Order.find({ paymentGroup: group }).lean();
  for (const o of rows) {
    for (const item of o.items || []) {
      await Product.updateOne(
        { id: item.productId },
        [
          {
            $set: {
              stock: { $max: [0, { $subtract: [{ $ifNull: ["$stock", 0] }, item.qty] }] },
              sold: { $add: [{ $ifNull: ["$sold", 0] }, item.qty] },
            },
          },
        ]
      );
    }
  }
  const code = rows[0]?.coupon;
  if (code) await Coupon.updateOne({ code }, { $inc: { used: 1 } });
  if (rows[0]) await CartItem.deleteMany({ userId: rows[0].userId });
}

function verifyStripeSignature(rawBody, signatureHeader, secret, toleranceSec = 300) {
  if (!signatureHeader || !secret) return false;
  const parts = signatureHeader.split(",").map((kv) => {
    const idx = kv.indexOf("=");
    return idx > 0 ? [kv.slice(0, idx).trim(), kv.slice(idx + 1).trim()] : ["", ""];
  });
  const timestamps = parts.filter(([k]) => k === "t").map(([, v]) => Number(v));
  const signatures = parts.filter(([k]) => k === "v1").map(([, v]) => v);
  if (!timestamps.length || !signatures.length) return false;
  const now = Math.floor(Date.now() / 1000);
  const validTs = timestamps.find((ts) => Number.isFinite(ts) && Math.abs(now - ts) <= toleranceSec);
  if (validTs === undefined) return false;
  const expected = crypto
    .createHmac("sha256", secret)
    .update(`${validTs}.${rawBody}`, "utf8")
    .digest("hex");
  return signatures.some((sig) => {
    try {
      return crypto.timingSafeEqual(
        Buffer.from(sig, "hex"),
        Buffer.from(expected, "hex")
      );
    } catch {
      return false;
    }
  });
}

function stripeGroupFromSession(session) {
  return String(session?.metadata?.paymentGroup || session?.client_reference_id || session?.metadata?.orderId || "");
}

async function markStripePaid(group, source) {
  const o = await Order.updateMany(
    { paymentGroup: group, paymentStatus: { $ne: "Paid" } },
    { $set: { paymentStatus: "Paid", status: "Confirmed" } }
  );
  if (!o.matchedCount) {
    console.warn("[Stripe] no orders matched paymentGroup", { group, source });
    return { matched: 0, modified: 0, finalized: false, reason: "not_found" };
  }
  if (!o.modifiedCount) return { matched: o.matchedCount, modified: 0, finalized: false, reason: "already_paid" };
  const t = await Transaction.updateMany({ paymentGroup: group }, { $set: { status: "Paid" } });
  console.info("[Stripe] payment finalized", { group, source, ordersMatched: o.matchedCount, ordersModified: o.modifiedCount, txMatched: t.matchedCount, txModified: t.modifiedCount });
  if (!t.matchedCount) console.warn("[Stripe] 0-matched DB update", { group, source, txMatched: t.matchedCount });
  await finalisePaymentGroup(group);
  return { matched: o.matchedCount, modified: o.modifiedCount, finalized: true };
}

async function markStripeFailed(group, source) {
  const o = await Order.updateMany(
    { paymentGroup: group, paymentStatus: { $ne: "Paid" } },
    { $set: { paymentStatus: "Failed", status: "Cancelled" } }
  );
  if (!o.matchedCount || !o.modifiedCount) return { matched: o.matchedCount, skipped: true };
  const t = await Transaction.updateMany({ paymentGroup: group }, { $set: { status: "Failed" } });
  console.info("[Stripe] payment marked failed", { group, source, ordersMatched: o.matchedCount, txMatched: t.matchedCount });
  if (!t.matchedCount) console.warn("[Stripe] 0-matched DB update", { group, source, txMatched: t.matchedCount });
  return { matched: o.matchedCount, modified: o.modifiedCount };
}

router.post("/webhook/stripe", async (req, res, next) => {
  try {
    if (!env.stripeWebhookSecret) {
      console.warn("[Stripe webhook] missing STRIPE_WEBHOOK_SECRET");
      return res.status(400).json({ error: "Invalid Stripe webhook signature." });
    }
    const sig = req.headers["stripe-signature"];
    if (!verifyStripeSignature(req.rawBody || "", sig, env.stripeWebhookSecret)) {
      console.warn("[Stripe webhook] invalid signature");
      return res.status(400).json({ error: "Invalid Stripe webhook signature." });
    }
    const event = JSON.parse(req.rawBody || "{}");
    const eventId = String(event.id || "");
    const session = event.data?.object;
    const group = stripeGroupFromSession(session);
    const paidTypes = new Set(["checkout.session.completed", "checkout.session.async_payment_succeeded"]);
    const failedTypes = new Set(["checkout.session.async_payment_failed"]);

    if (eventId) {
      const events = mongoose.connection.db.collection("stripe_events");
      if (!stripeEventsIndexPromise) {
        stripeEventsIndexPromise = events.createIndex({ eventId: 1 }, { unique: true }).catch((err) => {
          stripeEventsIndexPromise = null;
          throw err;
        });
      }
      await stripeEventsIndexPromise;
      const claim = await events.updateOne(
        { eventId },
        { $setOnInsert: { eventId, type: event.type, group, createdAt: new Date() } },
        { upsert: true }
      );
      if (!claim.upsertedCount) return res.json({ received: true, duplicate: true });
    }

    if (group && (paidTypes.has(event.type) || failedTypes.has(event.type))) {
      if (paidTypes.has(event.type)) await markStripePaid(group, `webhook:${event.type}`);
      else await markStripeFailed(group, `webhook:${event.type}`);
    } else {
      console.warn("[Stripe webhook] unmatched event", { type: event.type, hasGroup: Boolean(group), eventId: eventId || undefined });
    }
    return res.json({ received: true });
  } catch (err) {
    return next(err);
  }
});

async function verifySslcommerzTransaction(group, amount) {
  if (!env.sslStoreId || !env.sslStorePassword) return { ok: false, reason: "not_configured" };
  const base = env.sslApiUrl.replace(/\/gwprocess\/.*$/, "");
  const valId = group.val_id || "";
  const url = base + "/validator/api/validationserverAPI.php?val_id=" + encodeURIComponent(valId) + "&store_id=" + encodeURIComponent(env.sslStoreId) + "&store_passwd=" + encodeURIComponent(env.sslStorePassword) + "&format=json";
  try {
    const r = await fetchWithTimeout(url, {}, 10000);
    const j = await r.json();
    const valid = ["VALID", "VALIDATED"].includes(String(j.status || "").toUpperCase());
    const amtOk = amount ? Number(j.amount) >= Number(amount) - 0.01 : true;
    const tranOk = !j.tran_id || String(j.tran_id) === String(group.group);
    return { ok: valid && amtOk && tranOk, data: j };
  } catch {
    return { ok: false, reason: "verify_failed" };
  }
}

async function handlePaymentCallback(req, res, resultOverride) {
  const b = req.body || {};
  const group = String(b.group || b.tran_id || b.value_a || req.query?.group || "");
  const result = String(resultOverride || b.result || b.status || "").toLowerCase();
  const rows = await Order.find({ paymentGroup: group }).lean();
  if (!rows.length) return res.status(404).json({ error: "We couldn't find that payment session." });
  if (rows[0].userId !== req.user.id && req.user.role !== "admin") {
    return res.status(403).json({ error: "You do not have permission to verify this payment." });
  }
  const alreadyPaid = rows[0].paymentStatus === "Paid";
  const total = rows.reduce((a, o) => a + o.total, 0);

  if (!alreadyPaid && (result === "success" || result === "valid" || result === "validated")) {
    const method = rows[0].paymentMethod;
    if (method === "Stripe") {
      return res.status(403).json({ error: "Stripe payments are confirmed by secure webhook only." });
    }
    if (method === "SSLCommerz") {
      const v = await verifySslcommerzTransaction({ ...b, group, val_id: b.val_id || req.query?.val_id }, total);
      if (!v.ok) return res.status(400).json({ error: "Payment could not be verified with the gateway." });
    } else {
      return res.status(400).json({ error: "Unsupported payment verification method." });
    }
    await Order.updateMany({ paymentGroup: group }, { $set: { paymentStatus: "Paid", status: "Confirmed" } });
    await Transaction.updateMany({ paymentGroup: group }, { $set: { status: "Paid" } });
    await finalisePaymentGroup(group);
  } else if (!alreadyPaid && (result === "fail" || result === "failed" || result === "cancel" || result === "cancelled")) {
    const pay = (result === "cancel" || result === "cancelled") ? "Cancelled" : "Failed";
    await Order.updateMany({ paymentGroup: group }, { $set: { paymentStatus: pay, status: "Cancelled" } });
    await Transaction.updateMany({ paymentGroup: group }, { $set: { status: pay } });
  }

  const fresh = await Order.find({ paymentGroup: group }, { _id: 0 }).lean();
  const tx = await Transaction.find({ paymentGroup: group }, { _id: 0 }).lean();
  return res.json({ orders: fresh, transactions: tx, total: fresh.reduce((a, o) => a + o.total, 0) });
}

router.post("/success", requireAuth, paymentLimiter, async (req, res, next) => { try { return await handlePaymentCallback(req, res, "success"); } catch (e) { return next(e); } });
router.post("/fail", requireAuth, paymentLimiter, async (req, res, next) => { try { return await handlePaymentCallback(req, res, "fail"); } catch (e) { return next(e); } });
router.post("/cancel", requireAuth, paymentLimiter, async (req, res, next) => { try { return await handlePaymentCallback(req, res, "cancel"); } catch (e) { return next(e); } });
router.get("/success", requireAuth, paymentLimiter, async (req, res, next) => { try { return await handlePaymentCallback(req, res, "success"); } catch (e) { return next(e); } });
router.get("/fail", requireAuth, paymentLimiter, async (req, res, next) => { try { return await handlePaymentCallback(req, res, "fail"); } catch (e) { return next(e); } });
router.get("/cancel", requireAuth, paymentLimiter, async (req, res, next) => { try { return await handlePaymentCallback(req, res, "cancel"); } catch (e) { return next(e); } });

async function syncStripeSession({ group, sessionId, user, source }) {
  if (!group && !sessionId) return { status: 400, body: { error: "group or session_id is required." } };
  let paid = false;
  let resolvedGroup = group;
  if (sessionId) {
    if (!env.stripeSecretKey) return { status: 503, body: { error: "Stripe is not configured on the server." } };
    const sr = await fetchWithTimeout(`https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(sessionId)}`, {
      headers: { Authorization: `Bearer ${env.stripeSecretKey}` },
    }, 10000);
    const session = await sr.json();
    if (!sr.ok) return { status: 502, body: { error: session.error?.message || "Could not verify Stripe session." } };
    resolvedGroup = stripeGroupFromSession(session) || resolvedGroup;
    if (group && resolvedGroup && group !== resolvedGroup) return { status: 400, body: { error: "Stripe session does not match this payment group." } };
    paid = session.payment_status === "paid";
  }
  if (!resolvedGroup) return { status: 404, body: { error: "Payment group could not be resolved." } };
  const existing = await Order.findOne({ paymentGroup: resolvedGroup }, { _id: 0 }).lean();
  if (!existing) return { status: 404, body: { error: "We couldn't find that payment session." } };
  if (existing.userId !== user.id && user.role !== "admin") {
    return { status: 403, body: { error: "You do not have permission to verify this payment." } };
  }
  if (paid) await markStripePaid(resolvedGroup, source);
  const orders = await Order.find({ paymentGroup: resolvedGroup }, { _id: 0 }).lean();
  const tx = await Transaction.find({ paymentGroup: resolvedGroup }, { _id: 0 }).lean();
  return { status: 200, body: { verified: paid || orders[0].paymentStatus === "Paid", orders, transactions: tx, total: orders.reduce((a, o) => a + o.total, 0) } };
}

router.get("/stripe-status", requireAuth, paymentLimiter, async (req, res, next) => {
  try {
    const group = String(req.query?.group || "").trim();
    const sessionId = String(req.query?.session_id || "").trim();
    const out = await syncStripeSession({ group, sessionId, user: req.user, source: "stripe-status" });
    return res.status(out.status).json(out.body);
  } catch (err) {
    return next(err);
  }
});

router.post("/reconcile-stripe", requireAuth, paymentLimiter, async (req, res, next) => {
  try {
    const group = String(req.body?.group || req.query?.group || "").trim();
    const sessionId = String(req.body?.session_id || req.query?.session_id || "").trim();
    const out = await syncStripeSession({ group, sessionId, user: req.user, source: "reconcile-stripe" });
    return res.status(out.status).json(out.body);
  } catch (err) {
    return next(err);
  }
});

router.post("/", paymentLimiter, async (req, res, next) => {
  try {
    const b = req.body || {};

    if (b.action === "payment-callback") {
      if (!req.user) return res.status(401).json({ error: "Please log in first." });
      return await handlePaymentCallback(req, res);
    }

    if (!req.user) {
      return res.status(401).json({ error: "Please log in first." });
    }

    if (b.action === "coupon") {
      try {
        const r = await validateCoupon(b.code, Number(b.subtotal || 0));
        return res.json({ discount: r.discount, code: r.coupon?.code });
      } catch (err) {
        return res.status(400).json({ error: err.message });
      }
    }

    if (b.action === "cancel") {
      const o = await Order.findOne({ id: Number(b.id) });
      if (!o || o.userId !== req.user.id) {
        return res.status(404).json({ error: "Order not found." });
      }
      if (!["Pending", "Confirmed"].includes(o.status)) {
        return res.status(400).json({
          error: `This order is already ${o.status.toLowerCase()} and can't be cancelled.`,
        });
      }
      for (const item of o.items || []) {
        await Product.updateOne(
          { id: item.productId },
          { $inc: { stock: item.qty } }
        );
      }
      o.status = "Cancelled";
      if (o.paymentStatus !== "Paid") o.paymentStatus = "Cancelled";
      await o.save();
      await Transaction.updateMany(
        { orderId: o.id, status: { $ne: "Paid" } },
        { $set: { status: "Cancelled" } }
      );
      return res.json({ ok: true });
    }

    if (b.action === "status") {
      const o = await Order.findOne({ id: Number(b.id) });
      if (!o) return res.status(404).json({ error: "Order not found." });
      if (!canAccessStore(req.user, o.storeId)) {
        return res.status(403).json({
          error: "Managers can only update orders from their own store.",
        });
      }
      const nextStatus = normalizeStatus(b.status);
      if (!STRIPE_STATUSES.has(nextStatus)) {
        return res.status(400).json({ error: "Invalid order status." });
      }
      o.status = nextStatus;
      if (o.status === "Delivered" && o.paymentMethod === "Cash on Delivery") {
        o.paymentStatus = "Paid";
        await Transaction.updateOne({ orderId: o.id }, { $set: { status: "Paid" } });
      }
      await o.save();
      return res.json({ ok: true });
    }

    // Checkout
    const cartRows = await CartItem.aggregate([
      { $match: { userId: req.user.id } },
      {
        $lookup: {
          from: Product.collection.name,
          localField: "productId",
          foreignField: "id",
          as: "p",
        },
      },
      { $unwind: "$p" },
      {
        $addFields: {
          "p.storeId": { $ifNull: ["$p.storeId", "$p.store_id"] },
          "p.discountPrice": { $ifNull: ["$p.discountPrice", "$p.discount_price"] },
        },
      },
      {
        $project: {
          _id: 0,
          qty: 1,
          productId: "$p.id",
          name: "$p.name",
          image: "$p.image",
          unit: "$p.unit",
          price: "$p.price",
          discountPrice: "$p.discountPrice",
          stock: { $ifNull: ["$p.stock", 0] },
          storeId: { $ifNull: ["$p.storeId", 0] },
        },
      },
    ]);

    if (!cartRows.length) {
      return res.status(400).json({ error: "Your basket is empty — add something fresh first." });
    }
    if (!b.name?.trim() || !b.phone?.trim() || !b.address?.trim()) {
      return res.status(400).json({
        error: "Name, contact number and delivery address are all required.",
      });
    }
    const shortStock = cartRows.find((r) => r.qty > r.stock);
    if (shortStock) {
      return res.status(400).json({
        error: `Only ${shortStock.stock} × ${shortStock.name} left in stock. Adjust your basket and try again.`,
      });
    }

    const subtotalAll = cartRows.reduce(
      (a, r) => a + (r.discountPrice ?? r.price) * r.qty,
      0
    );
    let couponDiscount = 0;
    let couponCode = "";
    try {
      const r = await validateCoupon(b.coupon || "", subtotalAll);
      couponDiscount = r.discount;
      couponCode = r.coupon?.code || "";
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }

    const method =
      b.method === "SSLCommerz"
        ? "SSLCommerz"
        : b.method === "Stripe"
        ? "Stripe"
        : "Cash on Delivery";
    const group = uid("PAY");
    const byStore = new Map();
    cartRows.forEach((r) => {
      const sid = Number(r.storeId) || 0;
      byStore.set(sid, [...(byStore.get(sid) || []), { ...r, storeId: sid }]);
    });

    const created = [];
    let allocated = 0;
    let idx = 0;
    for (const [storeId, items] of byStore) {
      idx++;
      const subtotal = items.reduce(
        (a, r) => a + (r.discountPrice ?? r.price) * r.qty,
        0
      );
      const discount =
        idx === byStore.size
          ? couponDiscount - allocated
          : Math.round((couponDiscount * subtotal) / subtotalAll);
      allocated += discount;
      const delivery = subtotal >= 1500 ? 0 : 60;
      const orderId = await nextId("orders");
      const orderNumber = `GB-${Math.floor(1000 + Math.random() * 9000)}-${idx}`;

      const orderDoc = await Order.create({
        id: orderId,
        orderNumber,
        paymentGroup: group,
        userId: req.user.id,
        storeId,
        customerName: b.name.trim(),
        phone: b.phone.trim(),
        address: b.address.trim(),
        slot: b.slot || "As soon as possible",
        items: items.map((r) => ({
          productId: r.productId,
          name: r.name,
          image: r.image,
          unit: r.unit,
          storeId: r.storeId,
          price: r.discountPrice ?? r.price,
          qty: r.qty,
        })),
        subtotal,
        discount,
        delivery,
        total: subtotal - discount + delivery,
        coupon: couponCode,
        paymentMethod: method,
        paymentStatus: "Unpaid",
        status: "Pending",
      });

      const txId =
        method === "SSLCommerz"
          ? `SSL${Date.now().toString().slice(-10)}${orderId}`
          : method === "Stripe"
          ? `STR${Date.now().toString().slice(-10)}${orderId}`
          : `COD-${orderNumber}`;
      await Transaction.create({
        id: await nextId("transactions"),
        transactionId: txId,
        paymentGroup: group,
        orderId,
        userId: req.user.id,
        amount: orderDoc.total,
        status: "Unpaid",
        method,
      });

      created.push({ ...orderDoc.toJSON(), transactionId: txId });
    }

    const total = created.reduce((a, o) => a + o.total, 0);
    if (method === "Cash on Delivery") {
      await finalisePaymentGroup(group);
      return res.json({ orders: created, group, total, placed: true });
    }

    const origin = (req.headers.origin || env.primaryClientUrl).replace(/\/$/, "");

    if (method === "Stripe" && env.stripeSecretKey) {
      const form = new URLSearchParams({
        mode: "payment",
        success_url: `${origin}/success?group=${group}&session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${origin}/cancel?group=${group}`,
        "line_items[0][price_data][currency]": "bdt",
        "line_items[0][price_data][product_data][name]": "GreenBasket Grocery Order",
        "line_items[0][price_data][unit_amount]": String(Math.round(total * 100)),
        "line_items[0][quantity]": "1",
        "metadata[paymentGroup]": group,
        client_reference_id: group,
      });
      const r = await fetchWithTimeout("https://api.stripe.com/v1/checkout/sessions", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${env.stripeSecretKey}`,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: form,
      }, 10000);
      const j = await r.json();
      if (j.url) return res.json({ orders: created, group, total, gatewayUrl: j.url });
      return res.status(502).json({ error: j.error?.message || "Stripe checkout could not be created." });
    }

    if (method === "SSLCommerz" && env.sslStoreId && env.sslStorePassword) {
      const form = new URLSearchParams({
        store_id: env.sslStoreId,
        store_passwd: env.sslStorePassword,
        total_amount: String(total),
        currency: "BDT",
        tran_id: group,
        success_url: `${origin}/success?group=${group}`,
        fail_url: `${origin}/fail?group=${group}`,
        cancel_url: `${origin}/cancel?group=${group}`,
        cus_name: b.name,
        cus_email: req.user.email,
        cus_add1: b.address,
        cus_phone: b.phone,
        product_name: "GreenBasket groceries",
        product_category: "grocery",
        product_profile: "general",
        shipping_method: "YES",
      });
      try {
        const r = await fetchWithTimeout(env.sslApiUrl, { method: "POST", body: form }, 10000);
        const j = await r.json();
        if (j.GatewayPageURL) {
          return res.json({ orders: created, group, total, gatewayUrl: j.GatewayPageURL });
        }
      } catch {
        // Fall through to sandbox modal
      }
    }

    return res.json({ orders: created, group, total, sandbox: true });
  } catch (err) {
    return next(err);
  }
});

router.get("/", requireAuth, async (req, res, next) => {
  try {
    const filter =
      req.user.role === "admin"
        ? {}
        : req.user.role === "manager" || req.user.role === "store_manager"
        ? { storeId: req.user.storeId }
        : { userId: req.user.id };
    const orders = await Order.find(filter, { _id: 0 }).sort({ createdAt: -1 }).lean();
    return res.json({ orders });
  } catch (err) {
    return next(err);
  }
});

export default router;
