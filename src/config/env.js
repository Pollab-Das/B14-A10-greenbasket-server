import dotenv from "dotenv";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Load server/.env regardless of the working directory.
dotenv.config({ path: path.resolve(__dirname, "../../.env") });

const clientOrigins = (process.env.CLIENT_URL || "http://localhost:3000")
  .split(",")
  .map((o) => o.trim().replace(/\/$/, ""))
  .filter(Boolean);

const jwtSecret =
  process.env.JWT_SECRET ||
  process.env.BETTER_AUTH_SECRET ||
  "greenbasket-local-dev-jwt-secret-change-in-production";

if (
  process.env.NODE_ENV === "production" &&
  !process.env.JWT_SECRET &&
  !process.env.BETTER_AUTH_SECRET
) {
  throw new Error("JWT_SECRET or BETTER_AUTH_SECRET is required in production.");
}

export const env = {
  port: Number(process.env.PORT || 5000),
  nodeEnv: process.env.NODE_ENV || "development",
  mongoUri:
    process.env.MONGODB_URI ||
    process.env.MONGO_URI ||
    process.env.MONGODB_URL ||
    "",
  dbName: process.env.MONGODB_DB_NAME || process.env.DB_NAME || "greenbasket",
  jwtSecret,
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || "7d",
  clientOrigins,
  primaryClientUrl: clientOrigins[0] || "http://localhost:3000",
  googleClientId: process.env.GOOGLE_CLIENT_ID || "",
  googleClientSecret: process.env.GOOGLE_CLIENT_SECRET || "",
  stripeSecretKey: process.env.STRIPE_SECRET_KEY || "",
  stripeWebhookSecret: process.env.STRIPE_WEBHOOK_SECRET || "",
  sslStoreId: process.env.SSLCOMMERZ_STORE_ID || "",
  sslStorePassword: process.env.SSLCOMMERZ_STORE_PASSWORD || "",
  sslApiUrl:
    process.env.SSLCOMMERZ_API_URL ||
    "https://sandbox.sslcommerz.com/gwprocess/v4/api.php",
  imgbbKey: process.env.IMGBB_KEY || "",
  geminiApiKey: process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || "",
  geminiModel: process.env.GEMINI_MODEL || "gemini-2.5-flash",
};
