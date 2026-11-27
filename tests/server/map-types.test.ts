import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { GET } from "../../src/app/api/map/types/route";
import { getMapTypes, MAP_TYPES_TTL_MS, resetMapTypesCache } from "../../src/server/map/map-types";
import { buildPmtiles } from "./pmtiles-fixture";

const dir = mkdtempSync(path.join(tmpdir(), "mt-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const saved = process.env.IMAGERY_TILES_PATH;
beforeEach(() => resetMapTypesCache());
afterEach(() => {
  if (saved === undefined) delete process.env.IMAGERY_TILES_PATH;
  else process.env.IMAGERY_TILES_PATH = saved;
});

describe("GET /api/map/types (Req 15.9, 16.3)", () => {
  it("reports satellite unavailable with a reason when the file is missing, without a session", async () => {
    process.env.IMAGERY_TILES_PATH = path.join(dir, "missing.pmtiles");
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ satellite: { available: false, reason: "tileset file is missing" } });
  });

  it("reports available with the attribution for a valid fixture at IMAGERY_TILES_PATH", async () => {
    const p = path.join(dir, "ok.pmtiles");
    writeFileSync(
      p,
      buildPmtiles({
        metadata: { attribution: "Contains modified Copernicus Sentinel data 2025", luminance_p02: "0.04", luminance_p98: "0.6" },
      }),
    );
    process.env.IMAGERY_TILES_PATH = p;
    const body = (await (await GET()).json()) as { satellite: Record<string, unknown> };
    expect(body.satellite).toMatchObject({
      available: true,
      maxZoom: 14,
      attribution: "Contains modified Copernicus Sentinel data 2025",
      luminance: { p02: 0.04, p98: 0.6 },
    });
  });

  it("caches for 5 seconds and then re-reads", async () => {
    const p = path.join(dir, "later.pmtiles");
    const first = await getMapTypes(p, 1000);
    expect(first.satellite.available).toBe(false);
    writeFileSync(p, buildPmtiles({ metadata: {} }));
    expect((await getMapTypes(p, 1000 + MAP_TYPES_TTL_MS - 1)).satellite.available).toBe(false);
    expect((await getMapTypes(p, 1000 + MAP_TYPES_TTL_MS)).satellite.available).toBe(true);
  });
});
