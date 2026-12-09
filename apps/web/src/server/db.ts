import { Pool } from "pg";

const globalForDb = globalThis as typeof globalThis & {
  __spillPool?: Pool;
  __spillPoolUrl?: string;
};

export function getDatabase() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is required in live mode.");
  if (!globalForDb.__spillPool || globalForDb.__spillPoolUrl !== connectionString) {
    const previous = globalForDb.__spillPool;
    const pool = new Pool({
      connectionString,
      max: process.env.VERCEL_ENV ? 4 : 10,
      connectionTimeoutMillis: 5_000,
      idleTimeoutMillis: 10_000,
    });
    pool.on("error", (err) => console.error("Spill database pool error.", err.message));
    globalForDb.__spillPool = pool;
    globalForDb.__spillPoolUrl = connectionString;
    if (previous) {
      void previous.end().catch(() => {});
    }
  }
  return globalForDb.__spillPool;
}
