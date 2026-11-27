import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  defaultImageryPath,
  handleStaticRoutes,
  IMAGERY_URL_PATH,
  parseRange,
  TILES_URL_PATH,
} from "../../src/server/static-tiles";

const dir = mkdtempSync(path.join(tmpdir(), "tiles-"));
const file = path.join(dir, "trinidad.pmtiles");
const data = Buffer.from(Array.from({ length: 1000 }, (_, i) => i % 256));
writeFileSync(file, data);

function start(production: boolean, tilesPath: string): Promise<Server> {
  const server = createServer((req, res) => {
    if (!handleStaticRoutes(req, res, { production, tilesPath })) {
      res.writeHead(200).end("next");
    }
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}
function startRoutes(routes: Record<string, string>): Promise<Server> {
  const server = createServer((req, res) => {
    if (!handleStaticRoutes(req, res, { production: true, routes })) res.writeHead(200).end("next");
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}
const url = (s: Server, p: string) => `http://127.0.0.1:${(s.address() as AddressInfo).port}${p}`;

let prod: Server;
let dev: Server;
let missing: Server;

beforeAll(async () => {
  prod = await start(true, file);
  dev = await start(false, file);
  missing = await start(true, path.join(dir, "nope.pmtiles"));
});
afterAll(() => {
  prod.close();
  dev.close();
  missing.close();
  rmSync(dir, { recursive: true, force: true });
});

describe("static tiles (Req 47.1, 47.2, 50.11)", () => {
  it("serves the full file with Accept-Ranges", async () => {
    const r = await fetch(url(prod, TILES_URL_PATH));
    expect(r.status).toBe(200);
    expect(r.headers.get("accept-ranges")).toBe("bytes");
    expect(Buffer.from(await r.arrayBuffer()).equals(data)).toBe(true);
  });

  it("serves a 206 range", async () => {
    const r = await fetch(url(prod, TILES_URL_PATH), { headers: { Range: "bytes=10-19" } });
    expect(r.status).toBe(206);
    expect(r.headers.get("content-range")).toBe("bytes 10-19/1000");
    expect(Buffer.from(await r.arrayBuffer()).equals(data.subarray(10, 20))).toBe(true);
  });

  it("answers 416 for an unsatisfiable range", async () => {
    const r = await fetch(url(prod, TILES_URL_PATH), { headers: { Range: "bytes=5000-6000" } });
    expect(r.status).toBe(416);
    expect(r.headers.get("content-range")).toBe("bytes */1000");
  });

  it("answers 404 when the file is missing", async () => {
    expect((await fetch(url(missing, TILES_URL_PATH))).status).toBe(404);
  });

  it("answers /styleguide with 404 in production only", async () => {
    expect((await fetch(url(prod, "/styleguide"))).status).toBe(404);
    expect((await fetch(url(dev, "/styleguide"))).status).toBe(200);
  });

  it("serves the imagery path with range, 416 and 404 naming npm run map:imagery (Req 15.7, 15.8)", async () => {
    const imageryFile = path.join(dir, "img.pmtiles");
    writeFileSync(imageryFile, data);
    const routes = { [IMAGERY_URL_PATH]: imageryFile };
    const ok = await startRoutes(routes);
    const gone = await startRoutes({ [IMAGERY_URL_PATH]: path.join(dir, "none.pmtiles") });
    try {
      const full = await fetch(url(ok, IMAGERY_URL_PATH));
      expect(full.status).toBe(200);
      expect(full.headers.get("accept-ranges")).toBe("bytes");
      const part = await fetch(url(ok, IMAGERY_URL_PATH), { headers: { Range: "bytes=10-19" } });
      expect(part.status).toBe(206);
      expect(part.headers.get("content-range")).toBe("bytes 10-19/1000");
      expect((await fetch(url(ok, IMAGERY_URL_PATH), { headers: { Range: "bytes=5000-6000" } })).status).toBe(416);
      const miss = await fetch(url(gone, IMAGERY_URL_PATH));
      expect(miss.status).toBe(404);
      expect(await miss.text()).toContain("npm run map:imagery");
      // The vector path is not served when the table has no entry for it.
      expect((await fetch(url(ok, TILES_URL_PATH))).status).toBe(200 /* falls through to next */);
    } finally {
      ok.close();
      gone.close();
    }
  });

  it("serves both tilesets from one route table", async () => {
    const imageryFile = path.join(dir, "img2.pmtiles");
    writeFileSync(imageryFile, Buffer.from("imagery"));
    const both = await startRoutes({ [TILES_URL_PATH]: file, [IMAGERY_URL_PATH]: imageryFile });
    try {
      expect((await (await fetch(url(both, IMAGERY_URL_PATH))).text())).toBe("imagery");
      expect((await (await fetch(url(both, TILES_URL_PATH))).arrayBuffer()).byteLength).toBe(1000);
    } finally {
      both.close();
    }
  });

  it("reads IMAGERY_TILES_PATH with a public/tiles default (Req 15.8)", () => {
    expect(defaultImageryPath(({ IMAGERY_TILES_PATH: "D:\\x\\img.pmtiles" } as unknown as NodeJS.ProcessEnv))).toBe(
      path.resolve("D:\\x\\img.pmtiles"),
    );
    expect(defaultImageryPath({} as NodeJS.ProcessEnv)).toBe(
      path.resolve(process.cwd(), "public", "tiles", "trinidad-imagery.pmtiles"),
    );
    expect(defaultImageryPath(({ IMAGERY_TILES_PATH: "" } as unknown as NodeJS.ProcessEnv))).toBe(
      path.resolve(process.cwd(), "public", "tiles", "trinidad-imagery.pmtiles"),
    );
  });

  it("parses open-ended and suffix ranges", () => {
    expect(parseRange("bytes=990-", 1000)).toEqual({ start: 990, end: 999 });
    expect(parseRange("bytes=-100", 1000)).toEqual({ start: 900, end: 999 });
    expect(parseRange("bytes=0-5000", 1000)).toEqual({ start: 0, end: 999 });
    expect(parseRange("garbage", 1000)).toBeNull();
  });
});
