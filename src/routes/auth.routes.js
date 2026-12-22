import { Router } from "express";
import { User, Store, nextId } from "../models/index.js";
import { requireAuth } from "../middleware/auth.middleware.js";
import { fmtUser, hashPassword, verifyPassword, signToken } from "../utils/auth.js";
import { env } from "../config/env.js";
import { rateLimit } from "../middleware/rateLimit.middleware.js";
import { fetchWithTimeout } from "../utils/http.js";

const router = Router();
const authReadLimiter = rateLimit({ windowMs: 60_000, max: 120, key: "auth-read" });
const authWriteLimiter = rateLimit({ windowMs: 15 * 60_000, max: 30, key: "auth-write" });
const authSensitiveLimiter = rateLimit({ windowMs: 15 * 60_000, max: 10, key: "auth-sensitive" });

function limitByAction(req, res, next) {
  if (req.method === "GET") return authReadLimiter(req, res, next);
  const action = String(req.body?.action || "login").toLowerCase();
  if (action === "login" || action === "register" || action === "forgot") {
    return authSensitiveLimiter(req, res, next);
  }
  return authWriteLimiter(req, res, next);
}

router.use(limitByAction);

async function handleRegister(req, res) {
  const b = req.body || {};
  const email = String(b.email || "").toLowerCase().trim();
  const pw = String(b.password || "");
  if (!b.name?.trim() || !email.includes("@")) {
    return res.status(400).json({ error: "Please add your name and a valid email address." });
  }
  if (pw.length < 6 || !/[A-Z]/.test(pw) || !/[a-z]/.test(pw)) {
    return res.status(400).json({
      error: "Password needs 6+ characters, one uppercase and one lowercase letter.",
    });
  }
  const exists = await User.findOne({ email }).lean();
  if (exists) {
    return res.status(409).json({
      error: "An account with this email already exists. Try logging in.",
    });
  }

  // Public registration may only create customer or store-manager accounts (never admin).
  const role = b.role === "manager" || b.role === "store_manager" ? "manager" : "customer";
  let storeId = null;
  if (role === "manager") {
    storeId = await nextId("stores");
    await Store.create({
      id: storeId,
      name: b.storeName?.trim() || `${b.name.split(" ")[0]}'s Grocery`,
      area: b.area?.trim() || "Dhaka",
      address: b.area ? `${b.area}, Dhaka` : "Dhaka",
      image: "https://images.pexels.com/photos/5473228/pexels-photo-5473228.jpeg?auto=compress&cs=tinysrgb&w=1000",
      rating: 4.7,
      deliveryTime: "35–50 min",
      tagline: "A new neighbourhood store on GreenBasket.",
    });
  }

  const userId = await nextId("users");
  const user = await User.create({
    id: userId,
    name: b.name.trim(),
    email,
    passwordHash: hashPassword(pw),
    photoUrl: b.photoUrl || "",
    role,
    storeId,
    phone: b.phone || "",
    address: "",
    provider: "email",
  });
  if (storeId) {
    await Store.updateOne({ id: storeId }, { $set: { managerId: userId } });
  }
  return res.status(201).json({ ok: true, user: fmtUser(user) });
}

async function handleLogin(req, res) {
  const b = req.body || {};
  const email = String(b.email || "").toLowerCase().trim();
  const user = await User.findOne({ email }).lean();
  if (!user || !verifyPassword(String(b.password || ""), user.passwordHash)) {
    return res.status(401).json({
      error: "That email and password don't match an account. Check them and try again.",
    });
  }
  if (!user.active) {
    return res.status(403).json({
      error: "This account has been deactivated. Contact GreenBasket support.",
    });
  }
  return res.json({ token: signToken(user), user: fmtUser(user) });
}

async function upsertGoogleUser(profile) {
  const email = String(profile.email || "").toLowerCase().trim();
  if (!email) throw new Error("Google account did not provide an email.");
  if (profile.email_verified === false) throw new Error("Google email is not verified.");
  let user = await User.findOne({ email });
  if (!user) {
    const userId = await nextId("users");
    user = await User.create({
      id: userId,
      name: profile.name || "GreenBasket Customer",
      email,
      passwordHash: hashPassword(Math.random().toString(36) + "Gg1!"),
      photoUrl: profile.picture || "",
      role: "customer",
      provider: "google",
      active: true,
    });
  } else {
    const patch = { provider: user.provider || "google" };
    if (!user.photoUrl && profile.picture) patch.photoUrl = profile.picture;
    if ((!user.name || user.name === "GreenBasket Customer") && profile.name) patch.name = profile.name;
    if (Object.keys(patch).length) await User.updateOne({ _id: user._id }, { $set: patch });
    user = await User.findById(user._id);
  }
  if (!user.active) throw new Error("This account has been deactivated by the administrator.");
  return user;
}

async function handleGoogleExchange(req, res) {
  const { code, redirectUri } = req.body || {};
  if (!env.googleClientId || !env.googleClientSecret) {
    return res.status(503).json({ error: "Google OAuth is not configured on the server." });
  }
  if (!code || !redirectUri) return res.status(400).json({ error: "Missing Google authorization code." });
  const tokenRes = await fetchWithTimeout("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code: String(code),
      client_id: env.googleClientId,
      client_secret: env.googleClientSecret,
      redirect_uri: String(redirectUri),
      grant_type: "authorization_code",
    }),
  }, 10000);
  const tokenData = await tokenRes.json();
  if (!tokenRes.ok) {
    return res.status(401).json({ error: tokenData.error_description || "Google token exchange failed." });
  }
  // Verify via userinfo endpoint using access token
  const uiRes = await fetchWithTimeout("https://openidconnect.googleapis.com/v1/userinfo", {
    headers: { Authorization: `Bearer ${tokenData.access_token}` },
  }, 10000);
  const profile = await uiRes.json();
  if (!uiRes.ok || !profile.email) {
    return res.status(401).json({ error: "Could not read Google profile." });
  }
  const user = await upsertGoogleUser(profile);
  return res.json({ token: signToken(user), user: fmtUser(user) });
}

function googleAuthUrl(req) {
  const origin = (req.headers.origin || env.primaryClientUrl).replace(/\/$/, "");
  const redirectUri = `${origin}/api/auth/callback/google`;
  const state = String(req.query.next || "/dashboard/overview");
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.searchParams.set("client_id", env.googleClientId);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", "openid email profile");
  url.searchParams.set("access_type", "online");
  url.searchParams.set("prompt", "select_account");
  url.searchParams.set("state", state.startsWith("/") ? state : "/dashboard/overview");
  return url.toString();
}

async function handleForgot(req, res) {
  const email = String(req.body?.email || "").toLowerCase().trim();
  if (!email.includes("@")) return res.status(400).json({ error: "Please provide a valid email address." });
  await User.findOne({ email }, { _id: 1 }).lean();
  // Non-enumerating response; password-reset email delivery is intentionally not configured yet.
  return res.json({
    ok: true,
    message: "If an account matches that email, password reset instructions will be available once reset delivery is configured.",
  });
}

async function handleProfile(req, res) {
  const b = req.body || {};
  const user = await User.findOneAndUpdate(
    { id: req.user.id },
    {
      $set: {
        name: b.name?.trim() || req.user.name,
        photoUrl: b.photoUrl ?? req.user.photoUrl,
        phone: b.phone ?? req.user.phone,
        address: b.address ?? req.user.address,
      },
    },
    { new: true }
  ).lean();
  return res.json({ user: fmtUser(user) });
}

// Unified endpoint matching the frontend client contract
router.get("/", (req, res) => res.json({ user: req.user || null }));
router.get("/me", requireAuth, (req, res) => res.json({ user: req.user }));
router.get("/google/start", (req, res) => {
  if (!env.googleClientId) return res.status(503).json({ error: "Google OAuth is not configured." });
  return res.json({ url: googleAuthUrl(req) });
});

router.post("/", (req, res, next) => {
  const action = req.body?.action || "login";
  if (action === "register") return handleRegister(req, res).catch(next);
  if (action === "forgot") return handleForgot(req, res).catch(next);
  if (action === "profile") {
    return requireAuth(req, res, () => handleProfile(req, res).catch(next));
  }
  return handleLogin(req, res).catch(next);
});

// RESTful aliases (explicit limits for direct endpoints)
router.post("/register", authSensitiveLimiter, (req, res, next) => handleRegister(req, res).catch(next));
router.post("/login", authSensitiveLimiter, (req, res, next) => handleLogin(req, res).catch(next));
router.post("/google/exchange", authSensitiveLimiter, (req, res, next) => handleGoogleExchange(req, res).catch(next));
router.post("/forgot", authSensitiveLimiter, (req, res, next) => handleForgot(req, res).catch(next));
router.patch("/profile", requireAuth, (req, res, next) =>
  handleProfile(req, res).catch(next)
);

export default router;
