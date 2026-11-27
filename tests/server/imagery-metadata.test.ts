import { describe, expect, it } from "vitest";
import { imageryAttribution } from "../../src/copy/terms";
import {
  buildTilesetMetadata,
  checkTilesetSize,
  MAX_TILESET_BYTES,
  sensingYears,
  TILESET_METADATA_KEYS,
} from "../../src/server/map/imagery-metadata";

describe("imagery attribution (Req 16.1)", () => {
  it("names one year or a hyphenated pair", () => {
    expect(imageryAttribution([2025])).toBe("Contains modified Copernicus Sentinel data 2025");
    expect(imageryAttribution([2024, 2025])).toBe("Contains modified Copernicus Sentinel data 2024-2025");
  });
});

describe("sensingYears", () => {
  it("spans a year boundary and de-duplicates", () => {
    expect(sensingYears(["2025-01-03", "2024-12-28T10:00:00Z", "2025-02-01", "bad"])).toEqual([2024, 2025]);
  });
});

describe("buildTilesetMetadata (Req 16.7, 26.16)", () => {
  const report = {
    sceneDates: ["2024-12-28", "2025-01-03"],
    sceneCount: 12,
    stacUrl: "https://earth-search.aws.element84.com/v1",
    collection: "sentinel-2-l2a",
    periodStart: "2024-12-01",
    periodEnd: "2025-03-31",
  };
  const build = {
    name: "GhostLink satellite",
    bounds: [-61.95, 10.03, -60.89, 10.85] as [number, number, number, number],
    minZoom: 0,
    maxZoom: 14,
    bytes: 60_000_000,
    buildDate: "2025-04-02",
    stretch: { max: 0.3, gamma: 2.2 },
    toolVersions: { gdal: "x" },
    luminanceP02: 0.03,
    luminanceP98: 0.55,
  };

  it("writes every key of the Metadata table", () => {
    const m = buildTilesetMetadata(report, build);
    expect(Object.keys(m).sort()).toEqual([...TILESET_METADATA_KEYS].sort());
    expect(m.attribution).toBe("Contains modified Copernicus Sentinel data 2024-2025");
    expect(m.sensing_years).toBe("2024,2025");
    expect(m.period).toBe("2024-12-01/2025-03-31");
    expect(m.luminance_p02).toBe("0.03");
    expect(m.format).toBe("jpg");
  });

  it("refuses a report without scene dates", () => {
    expect(() => buildTilesetMetadata({ ...report, sceneDates: [] }, build)).toThrow(/scene date/);
  });
});

describe("checkTilesetSize (Req 26.17)", () => {
  it("passes at 150 MB and fails above", () => {
    expect(checkTilesetSize(MAX_TILESET_BYTES)).toEqual({ ok: true });
    const r = checkTilesetSize(MAX_TILESET_BYTES + 1);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toMatch(/150 MB/);
  });
});
