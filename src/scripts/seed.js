import { connectDb, disconnectDb } from "../config/db.js";
import { seedIfEmpty } from "../services/seed.js";

connectDb()
  .then(seedIfEmpty)
  .then((seeded) => {
    console.log(seeded ? "Database seeded." : "Database already has data; skipped seeding.");
    return disconnectDb();
  })
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("Seed failed:", err);
    process.exit(1);
  });
