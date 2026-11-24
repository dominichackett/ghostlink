import { readFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";

/**
 * AFSK worklet bundles (Req 1.1, 1.6, 1.7, 2.1). `scripts/build-worklets.ts` writes them to `.cache/worklets/`
 * (run by `predev` and `prebuild`), and the custom server answers these fixed URLs before Next.js. They stay out of
 * `public/`, which holds only fonts, tiles, glyphs and map styles (Req 42.3, 42.5).
 */
export const WORKLET_FILES = ["afsk-encoder.js", "afsk-decoder.js"] as const;
export const WORKLET_URL_PREFIX = "/worklets/";
/**
 * The MapLibre worker (Req 47.1). A bundled app cannot find it next to the MapLibre bundle, so the map controller
 * points MapLibre at this URL and the server reads the file from node_modules. It is not copied into `public/`.
 */
export const MAPLIBRE_WORKER_FILE = "maplibre-gl-worker.mjs";
export function defaultMapLibreDir(cwd: string = process.cwd()): string {
  return path.resolve(cwd, "node_modules", "maplibre-gl", "dist");
}

export function defaultWorkletDir(cwd: string = process.cwd()): string {
  return path.resolve(cwd, ".cache", "worklets");
}

function plain(res: ServerResponse, status: number, body: string, headers: Record<string, string> = {}): void {
  res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8", "Content-Length": Buffer.byteLength(body), ...headers });
  res.end(body);
}

/** Answers `/worklets/<name>.js` for the two bundle names only. Returns true when the request was handled. */
export function handleWorkletRoute(
  req: IncomingMessage, res: ServerResponse, dir: string, mapLibreDir: string = defaultMapLibreDir(),
): boolean {
  const pathname = (req.url ?? "/").split("?")[0] ?? "/";
  if (!pathname.startsWith(WORKLET_URL_PREFIX)) return false;
  const name = pathname.slice(WORKLET_URL_PREFIX.length);
  const isMapLibre = name === MAPLIBRE_WORKER_FILE;
  if (!isMapLibre && !(WORKLET_FILES as readonly string[]).includes(name)) {
    plain(res, 404, "Not found.");
    return true;
  }
  if (req.method !== "GET" && req.method !== "HEAD") {
    plain(res, 405, "Worklets accept GET and HEAD only.", { Allow: "GET, HEAD" });
    return true;
  }
  void readFile(path.join(isMapLibre ? mapLibreDir : dir, name)).then(
    (body) => {
      res.writeHead(200, {
        "Content-Type": "text/javascript; charset=utf-8",
        "Content-Length": body.length,
        "Cache-Control": "no-cache",
      });
      res.end(req.method === "HEAD" ? undefined : body);
    },
    () => plain(res, 404, isMapLibre ? `${name} is missing on the server. Run npm install.` : `Worklet ${name} is missing on the server. Build it with npm run worklets.`),
  );
  return true;
}
