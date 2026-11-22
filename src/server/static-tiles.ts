import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";

/** URL path of the self-hosted Vector Basemap (Req 47.1, 47.2). */
export const TILES_URL_PATH = "/tiles/trinidad.pmtiles";

/** Default location of the tileset. Override with the `TILES_PATH` environment variable. */
export function defaultTilesPath(env: NodeJS.ProcessEnv = process.env): string {
  return env.TILES_PATH && env.TILES_PATH.length > 0
    ? path.resolve(env.TILES_PATH)
    : path.resolve(process.cwd(), "public", "tiles", "trinidad.pmtiles");
}

export type ByteRange = { start: number; end: number };

/**
 * Parse a single-range `Range` header against a file size.
 * Returns `null` when the header is absent, malformed or multi-range (serve the full file),
 * `"unsatisfiable"` when the range lies outside the file (416), otherwise the inclusive range.
 */
export function parseRange(header: string | undefined, size: number): ByteRange | "unsatisfiable" | null {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m) return null;
  const [, a, b] = m;
  if (a === "" && b === "") return null;
  if (a === "") {
    // Suffix range: the last n bytes.
    const n = Number(b);
    if (n === 0 || size === 0) return "unsatisfiable";
    return { start: Math.max(0, size - n), end: size - 1 };
  }
  const start = Number(a);
  const end = b === "" ? size - 1 : Math.min(Number(b), size - 1);
  if (start >= size) return "unsatisfiable";
  if (b !== "" && Number(b) < start) return null; // invalid per RFC 9110: ignore the header
  return { start, end };
}

function plain(res: ServerResponse, status: number, body: string, headers: Record<string, string> = {}): void {
  res.writeHead(status, {
    "Content-Type": "text/plain; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    ...headers,
  });
  res.end(body);
}

/**
 * Serve the PMTiles file with `Accept-Ranges: bytes`, 206 for Range requests,
 * 416 for an unsatisfiable range and 404 when the file is missing (Req 47.1, 47.2).
 */
export async function serveTiles(req: IncomingMessage, res: ServerResponse, filePath: string): Promise<void> {
  if (req.method !== "GET" && req.method !== "HEAD") {
    plain(res, 405, "Tiles accept GET and HEAD only.", { Allow: "GET, HEAD" });
    return;
  }
  let size: number;
  try {
    const s = await stat(filePath);
    if (!s.isFile()) throw new Error("not a file");
    size = s.size;
  } catch {
    plain(res, 404, `Tileset ${TILES_URL_PATH} is missing on the server. Build it with scripts/fetch-tiles.ts.`);
    return;
  }

  const base = {
    "Content-Type": "application/octet-stream",
    "Accept-Ranges": "bytes",
    "Cache-Control": "public, max-age=86400",
  };
  const range = parseRange(req.headers.range, size);

  if (range === "unsatisfiable") {
    plain(res, 416, `Range is outside the ${size} byte tileset.`, { "Content-Range": `bytes */${size}` });
    return;
  }

  const { status, start, end } =
    range === null ? { status: 200, start: 0, end: size - 1 } : { status: 206, ...range };
  const length = size === 0 ? 0 : end - start + 1;
  const headers: Record<string, string | number> = { ...base, "Content-Length": length };
  if (status === 206) headers["Content-Range"] = `bytes ${start}-${end}/${size}`;
  res.writeHead(status, headers);

  if (req.method === "HEAD" || length === 0) {
    res.end();
    return;
  }
  const stream = createReadStream(filePath, { start, end });
  stream.on("error", () => res.destroy());
  res.on("close", () => stream.destroy());
  stream.pipe(res);
}

/**
 * Pre-Next.js request guard. Returns true when the request was answered here.
 * Handles the tileset and answers `/styleguide` with 404 in production (Req 50.11).
 */
export function handleStaticRoutes(
  req: IncomingMessage,
  res: ServerResponse,
  opts: { production: boolean; tilesPath: string },
): boolean {
  const pathname = (req.url ?? "/").split("?")[0] ?? "/";
  if (pathname === TILES_URL_PATH) {
    void serveTiles(req, res, opts.tilesPath).catch(() => {
      if (!res.headersSent) plain(res, 500, "Tileset could not be read. Check the server log.");
      else res.destroy();
    });
    return true;
  }
  if (opts.production && (pathname === "/styleguide" || pathname.startsWith("/styleguide/"))) {
    plain(res, 404, "Not found.");
    return true;
  }
  return false;
}
