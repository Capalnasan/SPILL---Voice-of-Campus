import { getMigrations } from "better-auth/db/migration";
import { readFile } from "node:fs/promises";
import pg from "pg";

if (!process.env.DATABASE_URL) throw new Error("Set DATABASE_URL before migrating.");
const database = new pg.Pool({ connectionString: process.env.DATABASE_URL });
try {
  const migration = await getMigrations({ database, rateLimit: { storage: "database" } });
  await migration.runMigrations();
  await database.query(await readFile(new URL("./community-schema.sql", import.meta.url), "utf8"));
  console.log("Spill database is ready.");
} finally {
  await database.end();
}
