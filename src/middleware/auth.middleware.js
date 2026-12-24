import mongoose from "mongoose";
import { User } from "../models/index.js";
import { fmtUser, verifyToken } from "../utils/auth.js";

/**
 * Extracts and verifies the JWT from the Authorization header.
 * Populates req.user if valid; leaves req.user null otherwise.
 */
export async function attachUser(req, _res, next) {
  req.user = null;
  const header = req.headers.authorization || "";
  if (!header.startsWith("Bearer ")) return next();
  const token = header.slice(7).trim();
  if (!token) return next();
  if (mongoose.connection.readyState !== 1) return next();

  try {
    const payload = verifyToken(token);
    const userId = Number(payload.sub);
    if (!Number.isFinite(userId)) return next();
    const user = await User.findOne({ id: userId }).lean();
    if (user && user.active) {
      req.user = fmtUser(user);
    }
  } catch {
    // Expired/invalid token or transient DB issue leaves req.user = null
  }
  return next();
}

/**
 * Blocks unauthenticated requests with 401.
 */
export function requireAuth(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ error: "Please log in first." });
  }
  return next();
}

/**
 * Role-based authorization middleware factory.
 * Example: requireRole("admin") or requireRole("admin", "manager")
 */
export function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: "Please log in first." });
    }
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({
        error: "You do not have permission to perform this action.",
      });
    }
    return next();
  };
}

/**
 * Verifies a store manager belongs to the given storeId (admins pass automatically).
 */
export function canAccessStore(user, storeId) {
  if (!user) return false;
  if (user.role === "admin") return true;
  return (
    (user.role === "manager" || user.role === "store_manager") &&
    Number(user.storeId) === Number(storeId)
  );
}
