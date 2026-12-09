import { toNextJsHandler } from "better-auth/next-js";
import { getAuth, isLiveMode } from "@/server/auth";

function handle(request: Request) {
  if (!isLiveMode()) return Response.json({ message: "Accounts are disabled in demo mode." }, { status: 404 });
  try {
    const handler = toNextJsHandler(getAuth());
    return request.method === "POST" ? handler.POST(request) : handler.GET(request);
  } catch {
    return Response.json({ message: "Account services are unavailable." }, { status: 503 });
  }
}

export { handle as GET, handle as POST };
