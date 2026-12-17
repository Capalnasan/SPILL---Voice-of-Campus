import { toNextJsHandler } from "better-auth/next-js";
import { appBasePath, appPath } from "@/lib/app-path";
import { getAuth, isLiveMode } from "@/server/auth";

function handle(request: Request) {
  if (!isLiveMode()) return Response.json({ message: "Accounts are disabled in demo mode." }, { status: 404 });
  try {
    const handler = toNextJsHandler(getAuth());
    const url = new URL(request.url);
    // Next.js removes its base path before calling route handlers. Better Auth matches the public URL.
    if (appBasePath && url.pathname.startsWith("/api/auth/")) {
      url.pathname = appPath(url.pathname as `/${string}`);
      request = new Request(url, request);
    }
    return request.method === "POST" ? handler.POST(request) : handler.GET(request);
  } catch {
    return Response.json({ message: "Account services are unavailable." }, { status: 503 });
  }
}

export { handle as GET, handle as POST };
