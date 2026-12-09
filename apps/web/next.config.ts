import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  allowedDevOrigins: ["127.0.0.1"],
  outputFileTracingIncludes: { "/api/community": ["../../docs/ai-moderation.md"] },
  logging: {
    incomingRequests: { ignore: [/\/api\/auth\/verify-email/, /\/api\/auth\/reset-password/, /^\/reset-password/] },
  },
  experimental: {
    optimizePackageImports: ["lucide-react"],
  },
};

export default nextConfig;
