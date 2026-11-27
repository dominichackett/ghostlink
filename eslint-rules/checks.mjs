// File-system checks that go with the lint gate (Req 42.3, 42.5).
import { readdirSync, statSync, existsSync } from "node:fs";
import { join, sep } from "node:path";

/** Allowed routes: `*` stands for any single or nested segment. */
export const ROUTE_ALLOWLIST = ["/", "/driver", "/dashboard", "/dashboard/settings", "/styleguide", "/api/*"];

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

/** Converts a path relative to src/app into a URL route, or null when the file is not a route. */
export function routeOf(relativePath) {
  const parts = relativePath.split(/[\\/]/);
  const file = parts.pop() ?? "";
  if (!/^(page|route)\.(tsx|ts|jsx|js)$/.test(file)) return null;
  const segments = parts.filter((p) => p && !/^\(.*\)$/.test(p));
  return "/" + segments.join("/");
}

export function isAllowedRoute(route) {
  return ROUTE_ALLOWLIST.some((allowed) =>
    allowed.endsWith("/*") ? route === allowed.slice(0, -2) || route.startsWith(allowed.slice(0, -1)) : route === allowed,
  );
}

/** Returns the routes under `appDir` that are not on the allowlist. */
export function findDisallowedRoutes(appDir) {
  if (!existsSync(appDir)) return [];
  const bad = [];
  for (const file of walk(appDir)) {
    const route = routeOf(file.slice(appDir.length + 1).split(sep).join("/"));
    if (route !== null && !isAllowedRoute(route)) bad.push(route);
  }
  return bad;
}

const FONT_EXT = /\.(woff2?|ttf|otf)$/i;

/** True when a path relative to public/ is a font, a tile archive, a glyph range or a map style. */
export function isAllowedPublicFile(relativePath) {
  const p = relativePath.split(/[\\/]/).join("/");
  const name = p.split("/").pop() ?? "";
  if (name === ".gitkeep") return true;
  if (p.startsWith("fonts/")) return FONT_EXT.test(name);
  if (p.startsWith("tiles/")) return /\.pmtiles$/i.test(name);
  if (p.startsWith("glyphs/") || p.startsWith("map/glyphs/")) return /\.pbf$/i.test(name);
  if (p.startsWith("map/")) return /^(style|map-style)[\w-]*\.json$/i.test(name) && p.split("/").length === 2;
  return /^map-style[\w-]*\.json$/i.test(p);
}

/** Returns files under `publicDir` that are not fonts, tiles, glyphs or the map style. */
export function findDisallowedPublicFiles(publicDir) {
  if (!existsSync(publicDir)) return [];
  return walk(publicDir)
    .map((f) => f.slice(publicDir.length + 1).split(sep).join("/"))
    .filter((rel) => !isAllowedPublicFile(rel));
}
