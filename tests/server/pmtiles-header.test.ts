import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { parsePmtilesHeader, readSatelliteInfo } from "../../src/server/map/pmtiles-header";
import { buildPmtiles } from "./pmtiles-fixture";

const dir = mkdtempSync(path.join(tmpdir(), "pmh-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
function write(name: string, buf: Buffer): string {
  const p = path.join(dir, name);
  writeFileSync(p, buf);
  return p;
}

const META = {
  attribution: "Contains modified Copernicus Sentinel data 2025",
  period: "2025-01-01/2025-03-31",
  luminance_p02: "0.04",
  luminance_p98: 0.6,
};

describe("parsePmtilesHeader (Req 15.9)", () => {
  it("reads zoom, tile type, compression, metadata location and bounds", () => {
    const r = parsePmtilesHeader(buildPmtiles({ metadata: META }));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.header).toMatchObject({ version: 3, internalCompression: 2, tileType: 3, minZoom: 0, maxZoom: 14 });
    expect(r.header.metadataOffset).toBe(127);
    expect(r.header.metadataLength).toBeGreaterThan(0);
    expect(r.header.bounds.west).toBeCloseTo(-61.95, 6);
    expect(r.header.bounds.south).toBeCloseTo(10.03, 6);
    expect(r.header.bounds.east).toBeCloseTo(-60.89, 6);
    expect(r.header.bounds.north).toBeCloseTo(10.85, 6);
  });

  it("rejects a wrong magic, a wrong version and a short buffer", () => {
    expect(parsePmtilesHeader(buildPmtiles({ magic: "NotTiles" }))).toMatchObject({ ok: false, reason: "not a PMTiles file" });
    expect(parsePmtilesHeader(buildPmtiles({ version: 2 }))).toMatchObject({ ok: false });
    expect(parsePmtilesHeader(buildPmtiles().subarray(0, 100))).toMatchObject({ ok: false });
  });
});

describe("readSatelliteInfo (Req 15.9)", () => {
  it("reads gzip metadata of a raster archive", async () => {
    const p = write("gz.pmtiles", buildPmtiles({ metadata: META, internalCompression: 2 }));
    const info = await readSatelliteInfo(p);
    expect(info).toMatchObject({
      available: true,
      minZoom: 0,
      maxZoom: 14,
      attribution: META.attribution,
      period: META.period,
      luminance: { p02: 0.04, p98: 0.6 },
    });
    if (info.available) expect(info.bytes).toBe(buildPmtiles({ metadata: META }).length);
  });

  it("reads uncompressed metadata", async () => {
    const p = write("raw.pmtiles", buildPmtiles({ metadata: META, internalCompression: 1 }));
    expect(await readSatelliteInfo(p)).toMatchObject({ available: true, attribution: META.attribution });
  });

  it("is available without attribution when the metadata lacks it", async () => {
    const p = write("noattr.pmtiles", buildPmtiles({ metadata: { name: "x" } }));
    const info = await readSatelliteInfo(p);
    expect(info.available).toBe(true);
    expect(info).not.toHaveProperty("attribution");
    expect(info).not.toHaveProperty("luminance");
  });

  it("is unavailable for a non-PMTiles file", async () => {
    const p = write("junk.pmtiles", Buffer.alloc(300, 1));
    expect(await readSatelliteInfo(p)).toEqual({ available: false, reason: "not a PMTiles file" });
  });

  it("is unavailable for a truncated file", async () => {
    const p = write("short.pmtiles", buildPmtiles().subarray(0, 60));
    expect(await readSatelliteInfo(p)).toMatchObject({ available: false });
    const cut = write("cut.pmtiles", buildPmtiles({ metadata: META }).subarray(0, 135));
    expect(await readSatelliteInfo(cut)).toMatchObject({ available: false });
  });

  it("is unavailable with reason 'not raster' for a vector archive", async () => {
    const p = write("mvt.pmtiles", buildPmtiles({ tileType: 1, metadata: {} }));
    expect(await readSatelliteInfo(p)).toEqual({ available: false, reason: "not raster" });
  });

  it("is unavailable for a missing file and never throws", async () => {
    expect(await readSatelliteInfo(path.join(dir, "absent.pmtiles"))).toMatchObject({ available: false });
  });

  it("is unavailable when the metadata is not valid JSON", async () => {
    const p = write("badjson.pmtiles", buildPmtiles({ metadata: "{nope", internalCompression: 1 }));
    expect(await readSatelliteInfo(p)).toMatchObject({ available: false });
  });
});
