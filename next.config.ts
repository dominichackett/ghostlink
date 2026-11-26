import type { NextConfig } from "next";

// Dev only: Next.js blocks `/_next/*` and HMR requests whose Origin hostname is not allowed, so a phone on the LAN
// loads the page but never hydrates past Startup. Entries are hostnames, no port, and `*` is exactly one label
// (https://nextjs.org/docs/app/api-reference/config/next-config-js/allowedDevOrigins). Defaults cover the private IPv4
// ranges and `.local` names. `GHOSTLINK_DEV_ORIGINS` (comma-separated) adds more (docs/lan-access.md).
const PRIVATE_LAN_ORIGINS = [
  "10.*.*.*",
  "192.168.*.*",
  ...Array.from({ length: 16 }, (_, i) => `172.${16 + i}.*.*`),
  "*.local",
];

function devOrigins(): string[] {
  const fromEnv = (process.env.GHOSTLINK_DEV_ORIGINS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return [...PRIVATE_LAN_ORIGINS, ...fromEnv];
}

const nextConfig: NextConfig = {
  allowedDevOrigins: devOrigins(),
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
