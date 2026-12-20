import express from "express";
import { env } from "./config/env.js";
import { connectDb } from "./config/db.js";
import { seedIfEmpty } from "./services/seed.js";
import { attachUser } from "./middleware/auth.middleware.js";
import {
  corsMiddleware,
  requestLogger,
  notFound,
  errorHandler,
} from "./middleware/error.middleware.js";

import healthRoutes from "./routes/health.routes.js";
import authRoutes from "./routes/auth.routes.js";
import productsRoutes from "./routes/products.routes.js";
import cartRoutes from "./routes/cart.routes.js";
import ordersRoutes from "./routes/orders.routes.js";
import dashboardRoutes from "./routes/dashboard.routes.js";
import aiRoutes from "./routes/ai.routes.js";
import uploadRoutes from "./routes/upload.routes.js";

const app = express();

// Core middleware
app.use(corsMiddleware);
app.use(
  express.json({
    limit: "5mb",
    verify: (req, _res, buf) => {
      if (req.originalUrl === "/api/orders/webhook/stripe") {
        req.rawBody = buf.toString("utf8");
      }
    },
  })
);
app.use(requestLogger);

// JWT extraction middleware — attaches req.user when Bearer token is valid
app.use(attachUser);
app.use("/api", async (req, res, next) => {
  if (req.path === "/health") return next();
  const { default: mongoose } = await import("mongoose");
  if (mongoose.connection.readyState !== 1) {
    return res.status(503).json({ error: "Database not connected. Set a valid MONGODB_URI in server/.env and ensure MongoDB is running, then retry." });
  }
  return next();
});

// Root banner
app.get("/", (_req, res) => {
  res.json({
    service: "GreenBasket API Server",
    status: "running",
    docs: {
      health: "GET /api/health",
      auth: "GET/POST /api/auth",
      products: "GET/POST/PUT/DELETE /api/products",
      cart: "GET/POST /api/cart",
      orders: "GET/POST /api/orders",
      dashboard: "GET/POST /api/dashboard",
      ai: "POST /api/ai",
      upload: "POST /api/upload",
    },
  });
});

// API Routes
app.use("/api/health", healthRoutes);
app.use("/api/auth", authRoutes);
app.use("/api/products", productsRoutes);
app.use("/api/cart", cartRoutes);
app.use("/api/orders", ordersRoutes);
app.use("/api/dashboard", dashboardRoutes);
app.use("/api/ai", aiRoutes);
app.use("/api/upload", uploadRoutes);

// 404 & global error handler
app.use(notFound);
app.use(errorHandler);

async function bootstrap() {
  // Start HTTP server first so localhost is reachable even if DB is temporarily unavailable.
  app.listen(env.port, () => {
    console.log(`[GreenBasket Server] Listening on http://localhost:${env.port}`);
    console.log(`[GreenBasket Server] Allowed CORS origins: ${env.clientOrigins.join(", ")}`);
  });

  const connectWithRetry = async (delay = 5000) => {
    try {
      await connectDb();
      const seeded = await seedIfEmpty();
      if (seeded) console.log("[GreenBasket Server] Initial data seeded.");
    } catch (err) {
      console.error("[GreenBasket Server] DB not ready:", err.message);
      console.error(`[GreenBasket Server] Retrying MongoDB connection in ${Math.round(delay / 1000)}s...`);
      setTimeout(() => connectWithRetry(Math.min(delay * 2, 30000)), delay);
    }
  };

  connectWithRetry(3000);
}

bootstrap();
