import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The tileset is served by server.ts, never bundled or traced by Next.js (Req 47.1).
  outputFileTracingExcludes: {
    "*": ["public/tiles/**", "**/*.pmtiles"],
  },
};

export default nextConfig;
