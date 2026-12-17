import { isLiveMode } from "@/server/auth";
import { getDatabase } from "@/server/db";

export const dynamic = "force-dynamic";

const noCache = { headers: { "Cache-Control": "no-store" } };

export async function GET() {
  if (!isLiveMode()) {
    return Response.json({ status: "ok", mode: "demo" }, { status: 200, ...noCache });
  }
  try {
    const database = getDatabase();
    const readiness = database.engine === "mariadb" ? "SELECT 1 FROM spill_identity_reveal_audit LIMIT 0" : "SELECT 1";
    await database.query(readiness);
    const release = process.env.SPILL_RELEASE;
    return Response.json({ status: "ok", mode: "live", database: "ok" }, {
      status: 200,
      headers: { ...noCache.headers, ...(release ? { "X-Spill-Release": release } : {}) },
    });
  } catch {
    return Response.json({ status: "unhealthy", mode: "live", database: "error" }, { status: 503, ...noCache });
  }
}
