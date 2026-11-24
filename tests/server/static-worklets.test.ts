import { describe, it, expect } from "vitest";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import { handleWorkletRoute } from "../../src/server/static-worklets";

function call(url: string, dir: string, method = "GET", mapLibreDir?: string) {
  return new Promise<{ handled: boolean; status?: number; headers?: Record<string, unknown>; body?: string }>((done) => {
    const res = {
      status: 0,
      headers: {} as Record<string, unknown>,
      writeHead(s: number, h: Record<string, unknown>) {
        this.status = s;
        this.headers = h;
      },
      end(b?: Buffer | string) {
        done({ handled: true, status: this.status, headers: this.headers, body: b === undefined ? "" : String(b) });
      },
    };
    const handled = handleWorkletRoute({ url, method } as IncomingMessage, res as unknown as ServerResponse, dir, mapLibreDir);
    if (!handled) done({ handled });
  });
}

describe("worklet route (Req 1.6, 2.1)", () => {
  const dir = mkdtempSync(join(tmpdir(), "gl-worklets-"));
  writeFileSync(join(dir, "afsk-encoder.js"), "registerProcessor();");

  it("serves a built bundle as JavaScript", async () => {
    const r = await call("/worklets/afsk-encoder.js?v=1", dir);
    expect(r.status).toBe(200);
    expect(r.headers?.["Content-Type"]).toMatch(/^text\/javascript/);
    expect(r.body).toBe("registerProcessor();");
  });

  it("answers 404 for a missing bundle and for any other name", async () => {
    expect((await call("/worklets/afsk-decoder.js", dir)).status).toBe(404);
    expect((await call("/worklets/../package.json", dir)).status).toBe(404);
    expect((await call("/worklets/other.js", dir)).status).toBe(404);
  });

  it("leaves other paths to Next.js", async () => {
    expect((await call("/driver", dir)).handled).toBe(false);
  });
});

describe("MapLibre worker route (Req 47.1)", () => {
  const dir = mkdtempSync(join(tmpdir(), "gl-worklets-"));
  const lib = mkdtempSync(join(tmpdir(), "gl-maplibre-"));
  writeFileSync(join(lib, "maplibre-gl-worker.mjs"), "export {};");
  it("serves the worker from the MapLibre directory as JavaScript", async () => {
    const r = await call("/worklets/maplibre-gl-worker.mjs", dir, "GET", lib);
    expect(r.status).toBe(200);
    expect(r.headers?.["Content-Type"]).toMatch(/^text\/javascript/);
    expect(r.body).toBe("export {};");
  });
  it("serves the real worker installed in node_modules", async () => {
    const r = await call("/worklets/maplibre-gl-worker.mjs", dir);
    expect(r.status).toBe(200);
  });
  it("answers 404 when the file is missing", async () => {
    expect((await call("/worklets/maplibre-gl-worker.mjs", dir, "GET", dir)).status).toBe(404);
  });
});
