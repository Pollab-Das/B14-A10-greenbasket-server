import mongoose from "mongoose";
import { env } from "./env.js";

let connected = false;
mongoose.set("bufferCommands", false);
mongoose.connection.on("disconnected", () => {
  connected = false;
  console.warn("[GreenBasket Server] MongoDB disconnected.");
});
mongoose.connection.on("error", (err) => {
  console.error("[GreenBasket Server] MongoDB error:", err.message);
});

export async function connectDb() {
  if (mongoose.connection.readyState === 1) {
    connected = true;
    return mongoose.connection;
  }
  const uri = String(env.mongoUri || "").trim();
  if (!uri) {
    throw new Error(
      "MONGODB_URI is missing in server/.env. Set it to your MongoDB Atlas URI or mongodb://127.0.0.1:27017/greenbasket for local MongoDB."
    );
  }
  if (/<cluster>|<username>|<password>/.test(uri)) {
    throw new Error(
      "MONGODB_URI has placeholder values (<cluster>/<username>/<password>). Put your real MongoDB URI in server/.env."
    );
  }
  try {
    await mongoose.connect(uri, {
      dbName: env.dbName,
      maxPoolSize: 10,
      serverSelectionTimeoutMS: 10000,
      connectTimeoutMS: 10000,
      bufferCommands: false,
    });
  } catch (err) {
    throw new Error(`MongoDB connection failed (${env.dbName}): ${err?.message || err}`);
  }
  connected = true;
  console.log(`[GreenBasket Server] Connected to MongoDB (${env.dbName})`);
  return mongoose.connection;
}

export async function disconnectDb() {
  await mongoose.disconnect();
  connected = false;
}
