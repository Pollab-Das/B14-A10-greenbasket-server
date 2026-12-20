import crypto from "crypto";
import jwt from "jsonwebtoken";
import { env } from "../config/env.js";

export function fmtUser(u) {
  if (!u) return null;
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    photoUrl: u.photoUrl || "",
    role: u.role,
    active: u.active,
    storeId: u.storeId ?? null,
    phone: u.phone || "",
    address: u.address || "",
    provider: u.provider || "email",
    createdAt: u.createdAt,
  };
}

export function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(pw, salt, 64).toString("hex");
  return `${salt}:${hash}`;
}

export function verifyPassword(pw, stored) {
  if (!stored || !stored.includes(":")) return false;
  const [salt, hash] = stored.split(":");
  if (!salt || !hash) return false;
  try {
    return crypto.timingSafeEqual(
      Buffer.from(hash, "hex"),
      crypto.scryptSync(pw, salt, 64)
    );
  } catch {
    return false;
  }
}

export function signToken(user) {
  return jwt.sign(
    {
      sub: user.id,
      role: user.role,
      storeId: user.storeId ?? null,
    },
    env.jwtSecret,
    { algorithm: "HS256", expiresIn: env.jwtExpiresIn }
  );
}

export function verifyToken(token) {
  return jwt.verify(token, env.jwtSecret, { algorithms: ["HS256"] });
}

export function uid(prefix) {
  return `${prefix}-${Date.now().toString(36).toUpperCase()}${Math.random()
    .toString(36)
    .slice(2, 6)
    .toUpperCase()}`;
}
