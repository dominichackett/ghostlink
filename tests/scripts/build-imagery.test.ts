import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  IMAGERY_BBOX,
  assertMaxZoom,
  assertMinZoom,
  chooseMode,
  dockerCommand,
  dockerPathProblem,
  luminanceWarning,
  overviewFactors,
  parseBuildArgs,
  planBuild,
  readMbtilesZooms,
  verifyTileset,
  writeMbtilesMetadata,
  zoom14Grid,
  type Probe,
} from "../../scripts/build-imagery";
import { buildTilesetMetadata, checkTilesetSize, MAX_TILESET_BYTES, parseCompositeReport } from "../../src/server/map/imagery-metadata";

const ROOT = process.cwd();
const SAMPLE_REPORT = path.resolve(__dirname, "../fixtures/composite-report.sample.json");

function plan(argv: string[] = [], env: Record<string, string | undefined> = {}) {
  const args = parseBuildArgs(argv, env);
  return { args, plan: planBuild(args, ROOT) };
}

describe("planBuild (Req 26.14, 26.15)", () => {
  it("orders the commands composite, warp, translate, overviews and then convert", () => {
    const { plan: p } = plan(["--start", "2025-01-01", "--end", "2025-12-31"]);
    expect(p.commands.map((c) => [c.id, c.cmd])).toEqual([
      ["composite", "python"],
      ["warp", "gdalwarp"],
      ["translate", "gdal_translate"],
      ["overviews", "gdaladdo"],
    ]);
    expect(p.convert.id).toBe("convert");
    expect(p.convert.cmd).toBe("pmtiles");
  });

  it("passes the composite options through and sets the work folder", () => {
    const { plan: p } = plan(["--start", "2025-01-01", "--end=2025-12-31", "--max-cloud", "30", "--licence-confirmed", "X licence"]);
    const [composite] = p.commands;
    expect(composite.args).toEqual([
      "scripts/imagery/build_composite.py", "--out-dir", ".cache/imagery/build",
      "--start", "2025-01-01", "--end", "2025-12-31", "--max-cloud", "30", "--licence-confirmed", "X licence",
    ]);
  });

  it("warps to EPSG:3857 with bilinear resampling at the zoom 14 resolution on the tile grid", () => {
    const { plan: p } = plan();
    const warp = p.commands[1].args;
    expect(warp).toContain("EPSG:3857");
    expect(warp[warp.indexOf("-r") + 1]).toBe("bilinear");
    const tr = warp.indexOf("-tr");
    expect(Number(warp[tr + 1])).toBeCloseTo(9.554628535647032, 9);
    expect(warp[tr + 1]).toBe(warp[tr + 2]);
    const te = warp.slice(warp.indexOf("-te") + 1, warp.indexOf("-te") + 5).map(Number);
    const tile = Number(warp[tr + 1]) * 256;
    const origin = 20037508.342789244;
    for (const v of te) expect(Math.abs(((v + origin) / tile) - Math.round((v + origin) / tile))).toBeLessThan(1e-6);
    // The extent covers the bounding box of Req 15.1.
    const g = zoom14Grid();
    te.forEach((v, i) => expect(v).toBeCloseTo(g.extent[i], 3));
    expect(g.tilesX).toBeGreaterThan(40);
    expect(g.tilesY).toBeGreaterThan(30);
    expect(g.extent[0]).toBeLessThan(-61.95 * origin / 180);
    expect(g.extent[2]).toBeGreaterThan(-60.89 * origin / 180);
  });

  it("cuts JPEG quality 85 MBTiles, then average overviews down to zoom 0", () => {
    const { plan: p } = plan();
    expect(p.commands[2].args).toEqual([
      "-of", "MBTILES", "-co", "TILE_FORMAT=JPEG", "-co", "QUALITY=85",
      ".cache/imagery/build/warped-3857.tif", ".cache/imagery/build/trinidad-imagery.mbtiles",
    ]);
    const addo = p.commands[3].args;
    expect(addo.slice(0, 3)).toEqual(["-r", "average", ".cache/imagery/build/trinidad-imagery.mbtiles"]);
    expect(addo.slice(3)).toEqual(overviewFactors().map(String));
    expect(overviewFactors()).toHaveLength(14);
    expect(overviewFactors().at(-1)).toBe(16384);
  });

  it("converts to a temporary file next to the target, default target is the server path", () => {
    const { plan: p } = plan();
    expect(p.paths.out.endsWith(path.join("public", "tiles", "trinidad-imagery.pmtiles"))).toBe(true);
    expect(path.dirname(p.paths.tmpOut)).toBe(path.dirname(p.paths.out));
    expect(p.paths.tmpOut).not.toBe(p.paths.out);
    expect(p.convert.args[0]).toBe("convert");
  });

  it("honours --out", () => {
    const out = path.resolve(ROOT, "build", "sat.pmtiles");
    const { plan: p } = plan(["--out", out]);
    expect(p.paths.out).toBe(out);
    expect(p.paths.tmpOut).toBe(path.join(path.dirname(out), "sat.tmp.pmtiles"));
    expect(p.convert.args[2]).toBe("build/sat.tmp.pmtiles");
  });

  it("honours IMAGERY_TILES_PATH like the server", () => {
    const target = path.resolve(ROOT, "elsewhere", "imagery.pmtiles");
    const { plan: p } = plan([], { IMAGERY_TILES_PATH: target });
    expect(p.paths.out).toBe(target);
  });
});

describe("parseBuildArgs", () => {
  it("names an unknown option", () => {
    expect(() => parseBuildArgs(["--nope"], {})).toThrow(/Unknown option --nope/);
  });
  it("names an option without a value", () => {
    expect(() => parseBuildArgs(["--start"], {})).toThrow(/--start needs a value/);
    expect(() => parseBuildArgs(["--start", "--end", "2025-01-01"], {})).toThrow(/--start needs a value/);
  });
  it("reads the mode flags", () => {
    expect(parseBuildArgs(["--docker"], {}).mode).toBe("docker");
    expect(parseBuildArgs(["--native"], {}).mode).toBe("native");
    expect(parseBuildArgs([], {}).mode).toBe("auto");
  });
});

describe("prerequisite check (Req 26.1)", () => {
  const allOk: Probe = () => true;
  const without = (...cmds: string[]): Probe => (cmd, args) => !cmds.includes(args[0] === "-c" ? `${cmd} -c` : cmd);

  it("uses this PC when every tool is present", () => {
    expect(chooseMode("auto", allOk)).toEqual({ ok: true, mode: "native" });
  });

  it("names a missing Python", () => {
    const r = chooseMode("native", without("python"));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toMatch(/Python was not found as "python"/);
  });

  it("names missing Python packages", () => {
    const r = chooseMode("native", without("python -c"));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toMatch(/pystac_client, rasterio and numpy.*requirements\.txt/);
  });

  it("names a missing GDAL tool and a missing pmtiles", () => {
    const r = chooseMode("native", without("gdalwarp", "pmtiles"));
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.message).toMatch(/"gdalwarp" was not found/);
      expect(r.message).toMatch(/"pmtiles" command was not found/);
    }
  });

  it("falls back to Docker when the native tools are incomplete", () => {
    expect(chooseMode("auto", without("pmtiles"))).toEqual({ ok: true, mode: "docker" });
  });

  it("fails with both lists when neither works", () => {
    const r = chooseMode("auto", without("pmtiles", "docker"));
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.message).toMatch(/This PC:/);
      expect(r.message).toMatch(/Docker:\n- Docker was not found/);
    }
  });

  it("names Docker when --docker is forced and the engine is down", () => {
    const r = chooseMode("docker", without("docker"));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toMatch(/Docker was not found, or its engine is not running/);
  });
});

describe("Docker mode", () => {
  it("mounts the repository and keeps the command", () => {
    const { plan: p } = plan();
    const line = dockerCommand(p.commands[1], ROOT, 1000, 1000);
    expect(line.cmd).toBe("docker");
    expect(line.args.slice(0, 8)).toEqual(["run", "--rm", "--user", "1000:1000", "-v", `${ROOT}:/work`, "-w", "/work"]);
    expect(line.args).toContain("gdalwarp");
  });

  it("refuses paths outside the repository", () => {
    const outside = path.resolve(ROOT, "..", "elsewhere", "x.pmtiles");
    const { args, plan: p } = plan(["--out", outside]);
    expect(dockerPathProblem(p, args, ROOT)).toMatch(/--out.*outside the repository/);
    const { args: a2, plan: p2 } = plan();
    expect(dockerPathProblem(p2, a2, ROOT)).toBeNull();
  });
});

describe("zoom assertion (Req 26.14)", () => {
  it("accepts maxzoom 14 and refuses everything else", () => {
    expect(() => assertMaxZoom(14, 14)).not.toThrow();
    expect(() => assertMaxZoom(null, 14)).not.toThrow();
    expect(() => assertMaxZoom(13, 13)).toThrow(/maxzoom 13/);
    expect(() => assertMaxZoom(14, 13)).toThrow(/not 14/);
    expect(() => assertMaxZoom(14, null)).toThrow(/no as its highest tile zoom|not 14/);
    expect(() => assertMinZoom(0)).not.toThrow();
    expect(() => assertMinZoom(3)).toThrow(/lowest zoom 3/);
  });
});

describe("size gate (Req 15.3, 26.17)", () => {
  it("fails above 150 MB with the limit in the message", () => {
    expect(checkTilesetSize(MAX_TILESET_BYTES).ok).toBe(true);
    const r = checkTilesetSize(MAX_TILESET_BYTES + 1);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toMatch(/150 MB/);
  });
});

describe("luminance warning (design, Marker legibility)", () => {
  it("is silent inside 0.01 to 0.65 and names the value outside", () => {
    expect(luminanceWarning(0.02, 0.6)).toBeNull();
    expect(luminanceWarning(0.005, 0.6)).toMatch(/2nd percentile 0.005/);
    expect(luminanceWarning(0.02, 0.7)).toMatch(/98th percentile 0.7/);
  });
});

describe("composite-report.json contract with build_composite.py", () => {
  const raw: unknown = JSON.parse(readFileSync(SAMPLE_REPORT, "utf8"));

  it("parses a report written by the Python script", () => {
    const parsed = parseCompositeReport(raw);
    expect(parsed.report).toMatchObject({
      sceneCount: 3,
      stacUrl: "https://earth-search.aws.element84.com/v1",
      collection: "sentinel-2-l2a",
      periodStart: "2025-01-01",
      periodEnd: "2025-03-31",
      sceneDates: ["2024-12-28", "2025-02-01", "2025-02-01"],
      licence: "Copernicus Sentinel data, free, full and open",
    });
    expect(parsed.stretch).toMatchObject({ reflectance_max: 0.3, gamma: 2.2 });
    expect(parsed.toolVersions.rasterio).toBeTruthy();
    expect(parsed.residualGapPercent).toBe(0);
    expect(parsed.luminanceP02).toBeLessThanOrEqual(parsed.luminanceP98);
  });

  it("feeds buildTilesetMetadata with a two-year attribution", () => {
    const parsed = parseCompositeReport(raw);
    const rows = buildTilesetMetadata(parsed.report, {
      name: "t", bounds: [...IMAGERY_BBOX], minZoom: 0, maxZoom: 14, bytes: 1, buildDate: "2025-04-02",
      stretch: parsed.stretch, toolVersions: parsed.toolVersions, luminanceP02: parsed.luminanceP02, luminanceP98: parsed.luminanceP98,
    });
    expect(rows.attribution).toBe("Contains modified Copernicus Sentinel data 2024-2025");
    expect(rows.collection).toBe("sentinel-2-l2a");
  });

  it("refuses a failed or incomplete report", () => {
    expect(() => parseCompositeReport({ ...(raw as object), status: "failed", error: "Residual Gap is 3 percent" })).toThrow(/did not finish.*Residual Gap/);
    const { luminance: _omit, ...rest } = raw as Record<string, unknown>;
    expect(() => parseCompositeReport(rest)).toThrow(/luminance\.p02/);
    expect(() => parseCompositeReport(null)).toThrow(/not a JSON object/);
  });

  it("records a licence given with --licence-confirmed", () => {
    const parsed = parseCompositeReport({ ...(raw as object), licence: "Other open licence" });
    const rows = buildTilesetMetadata(parsed.report, {
      name: "t", bounds: [...IMAGERY_BBOX], minZoom: 0, maxZoom: 14, bytes: 1, buildDate: "2025-04-02",
      stretch: {}, toolVersions: {}, luminanceP02: 0.1, luminanceP98: 0.5,
    });
    expect(rows.licence).toBe("Other open licence");
  });
});

describe("MBTiles metadata and PMTiles conversion", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "ghostlink-imagery-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  function makeMbtiles(file: string, zooms: number[]): void {
    const db = new DatabaseSync(file);
    db.exec("CREATE TABLE metadata (name TEXT, value TEXT); CREATE TABLE tiles (zoom_level INTEGER, tile_column INTEGER, tile_row INTEGER, tile_data BLOB);");
    db.prepare("INSERT INTO metadata VALUES ('maxzoom', ?)").run(String(Math.max(...zooms)));
    db.prepare("INSERT INTO metadata VALUES ('description', 'from gdal')").run();
    const ins = db.prepare("INSERT INTO tiles VALUES (?, ?, ?, ?)");
    // FF D8 FF is the start of a JPEG. pmtiles convert copies the bytes and does not decode them.
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 0xff, 0xd9]);
    for (const z of zooms) {
      const n = 2 ** z;
      ins.run(z, Math.floor(n * 0.17), n - 1 - Math.floor(n * 0.47), jpeg);
    }
    db.close();
  }

  it("reads the zoom range and replaces metadata rows, keeping the others", () => {
    const file = path.join(dir, "a.mbtiles");
    makeMbtiles(file, [12, 13, 14]);
    expect(readMbtilesZooms(file)).toEqual({ tilesMin: 12, tilesMax: 14, metadataMax: 14 });
    writeMbtilesMetadata(file, { maxzoom: "14", attribution: "x" });
    writeMbtilesMetadata(file, { attribution: "y" });
    const db = new DatabaseSync(file, { readOnly: true });
    const rows = db.prepare("SELECT name, value FROM metadata ORDER BY name").all().map((r) => [r.name, r.value]);
    db.close();
    expect(rows).toEqual([["attribution", "y"], ["description", "from gdal"], ["maxzoom", "14"]]);
  });

  const pmtiles = process.env.PMTILES_BIN ?? "pmtiles";
  const hasPmtiles = spawnSync(pmtiles, ["version"], { stdio: "ignore" }).status === 0;

  it.skipIf(!hasPmtiles)("converts with pmtiles, then verifyTileset accepts the metadata and refuses a mismatch", () => {
    const parsed = parseCompositeReport(JSON.parse(readFileSync(SAMPLE_REPORT, "utf8")));
    const mb = path.join(dir, "b.mbtiles");
    makeMbtiles(mb, Array.from({ length: 15 }, (_, z) => z));
    const rows = buildTilesetMetadata(parsed.report, {
      name: "GhostLink satellite imagery", bounds: [...IMAGERY_BBOX], minZoom: 0, maxZoom: 14, bytes: statSync(mb).size, buildDate: "2025-04-02",
      stretch: parsed.stretch, toolVersions: parsed.toolVersions, luminanceP02: parsed.luminanceP02, luminanceP98: parsed.luminanceP98,
    });
    writeMbtilesMetadata(mb, rows);
    const out = path.join(dir, "b.tmp.pmtiles");
    const r = spawnSync(pmtiles, ["convert", mb, out], { encoding: "utf8" });
    expect(r.status, r.stderr).toBe(0);
    expect(verifyTileset(out, rows)).toEqual([]);
    expect(verifyTileset(out, { ...rows, attribution: "Contains modified Copernicus Sentinel data 1999" }).join(" ")).toMatch(/attribution/);
  });
});
