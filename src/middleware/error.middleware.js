import cors from "cors";
import { env } from "../config/env.js";

/**
 * Dynamic CORS middleware honoring comma-separated CLIENT_URL origins.
 */
export const corsMiddleware = cors({
  origin: (origin, callback) => {
    // Allow non-browser clients (curl, server-to-server webhooks)
    if (!origin) return callback(null, true);
    const clean = origin.replace(/\/$/, "");
    if (
      env.clientOrigins.includes("*") ||
      env.clientOrigins.includes(clean)
    ) {
      return callback(null, true);
    }
    return callback(new Error(`Origin ${origin} not allowed by CORS`));
  },
  credentials: true,
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization", "stripe-signature"],
});

/**
 * Lightweight request logger (never logs credentials or tokens).
 */
export function requestLogger(req, res, next) {
  const start = Date.now();
  res.on("finish", () => {
    if (req.path === "/api/health") return;
    const ms = Date.now() - start;
    console.log(
      `[API] ${req.method} ${req.originalUrl} -> ${res.statusCode} (${ms}ms)`
    );
  });
  next();
}

export function notFound(req, res) {
  res.status(404).json({
    error: `Route not found: ${req.method} ${req.originalUrl}`,
  });
}

// eslint-disable-next-line no-unused-vars
export function errorHandler(err, _req, res, _next) {
  console.error("[GreenBasket Server Error]", err.message);
  if (err.message?.includes("not allowed by CORS")) {
    return res.status(403).json({ error: err.message });
  }
  const status = Number(err.status || err.statusCode || 500);
  res.status(status).json({
    error: status >= 500 ? "Unexpected server error. Please try again." : err.message,
  });
}
