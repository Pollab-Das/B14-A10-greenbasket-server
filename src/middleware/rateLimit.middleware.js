const buckets = new Map();

export function rateLimit({ windowMs = 60_000, max = 30, key = "rl" } = {}) {
  return (req, res, next) => {
    const ip = req.ip || req.headers["x-forwarded-for"] || req.socket?.remoteAddress || "unknown";
    const id = `${key}:${ip}`;
    const now = Date.now();
    const entry = buckets.get(id);
    if (!entry || now > entry.resetAt) {
      buckets.set(id, { count: 1, resetAt: now + windowMs });
      return next();
    }
    entry.count += 1;
    if (entry.count > max) {
      const retryAfter = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
      res.set("Retry-After", String(retryAfter));
      return res.status(429).json({ error: "Too many requests. Please try again later.", retryAfter });
    }
    return next();
  };
}
