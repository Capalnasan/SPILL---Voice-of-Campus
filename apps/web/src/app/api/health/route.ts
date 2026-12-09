import { isLiveMode } from "@/server/auth";
import { getDatabase } from "@/server/db";

export const dynamic = "force-dynamic";

const noCache = { headers: { "Cache-Control": "no-store" } };

export async function GET() {
  if (!isLiveMode()) {
    return Response.json({ status: "ok", mode: "demo" }, { status: 200, ...noCache });
  }
  try {
    await getDatabase().query("SELECT 1");
    return Response.json({ status: "ok", mode: "live", database: "ok" }, { status: 200, ...noCache });
  } catch {
    return Response.json({ status: "unhealthy", mode: "live", database: "error" }, { status: 503, ...noCache });
  }
}
