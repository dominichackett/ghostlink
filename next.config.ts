import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Turbopack's on-disk dev cache goes stale when sources change while the server is off (git checkout,
  // `next build`, edits). On restart the dev server then sends a "restart" HMR message plus
  // `reloadPage: HMR hash mismatch` for every page load, and the browser reloads about 7 times a second
  // (Req 50.3, task 20.3). Starting cold costs a few seconds, so the cache is off.
  experimental: {
    turbopackFileSystemCacheForDev: false,
  },
  // The tileset is served by server.ts, never bundled or traced by Next.js (Req 47.1).
  outputFileTracingExcludes: {
    "*": ["public/tiles/**", "**/*.pmtiles"],
  },
};

export default nextConfig;
