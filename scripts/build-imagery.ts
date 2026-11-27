/**
 * `npm run map:imagery`: build the Satellite Tileset `public/tiles/trinidad-imagery.pmtiles`
 * (ghostlink-admin-maps Req 15.3, 16.7, 26.1, 26.14-26.17, design "Imagery Pipeline").
 *
 * Runs on a PC with internet access, never inside the server, the apps or CI. Downloads many GB of Sentinel-2 data.
 *
 * Phases, in order:
 *   1. composite   python scripts/imagery/build_composite.py (STAC search, windowed reads, tiered median, gap fill, stretch)
 *   2. warp        gdalwarp to EPSG:3857, bilinear, at the zoom 14 resolution on the tile grid
 *   3. translate   gdal_translate to MBTiles, JPEG quality 85 (zoom 14 only), then assert maxzoom is 14
 *   4. overviews   gdaladdo average, zoom 13 down to 0
 *   5. metadata    rows written into the MBTiles `metadata` table with node:sqlite (buildTilesetMetadata)
 *   6. convert     pmtiles convert to a temporary file next to the target
 *   7. verify      size gate (150 MB), header and metadata check, then rename onto the target
 *
 * Options not listed here go to build_composite.py unchanged: --start --end --max-cloud --min-scenes --max-gap-percent
 * --stac-url --scenes --collection --licence-confirmed --cache.
 *   --out <file>       target path (default IMAGERY_TILES_PATH or public/tiles/trinidad-imagery.pmtiles)
 *   --work-dir <dir>   intermediate files (default .cache/imagery/build)
 *   --docker | --native  force the container or the tools of this PC (default: this PC if complete, else Docker)
 *   --python <cmd>     Python of the native mode (default python)
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { IMAGERY_LUMINANCE } from "../src/design/tokens";
import {
  buildTilesetMetadata,
  checkTilesetSize,
  parseCompositeReport,
  TILESET_METADATA_KEYS,
  type BuildInfo,
  type ParsedCompositeReport,
  type TilesetMetadataKey,
} from "../src/server/map/imagery-metadata";
import {
  isRasterTileType,
  parsePmtilesHeader,
  PMTILES_COMPRESSION,
  PMTILES_HEADER_BYTES,
  PMTILES_TILE_TYPE,
} from "../src/server/map/pmtiles-header";
import { defaultImageryPath } from "../src/server/static-tiles";

/** Req 15.1: west, south, east, north in degrees. */
export const IMAGERY_BBOX = [-61.95, 10.03, -60.89, 10.85] as const;
export const MIN_ZOOM = 0;
export const MAX_ZOOM = 14;
export const TILE_SIZE = 256;
export const JPEG_QUALITY = 85;
export const DOCKER_IMAGE = "ghostlink-imagery";
export const DEFAULT_WORK_DIR = ".cache/imagery/build";
export const TILESET_NAME = "GhostLink satellite imagery";

/** Half the circumference of the Web Mercator world in metres (pi times the WGS 84 radius). */
const ORIGIN_SHIFT = Math.PI * 6378137;

export type Mode = "auto" | "native" | "docker";

export interface BuildArgs {
  /** Options that build_composite.py receives unchanged, as flag and value pairs in the order given. */
  composite: string[];
  /** The value of `--scenes`, if given. Docker mode checks that it lies inside the repository. */
  scenes?: string;
  out: string;
  workDir: string;
  mode: Mode;
  python: string;
  help: boolean;
}

const COMPOSITE_FLAGS = [
  "--start", "--end", "--max-cloud", "--min-scenes", "--max-gap-percent", "--stac-url", "--scenes", "--collection",
  "--licence-confirmed", "--cache",
] as const;

/** Parse the command line. Throws an Error naming an unknown option or a missing value. */
export function parseBuildArgs(argv: readonly string[], env: Record<string, string | undefined> = process.env): BuildArgs {
  const args: BuildArgs = {
    composite: [],
    out: defaultImageryPath(env as NodeJS.ProcessEnv),
    workDir: DEFAULT_WORK_DIR,
    mode: "auto",
    python: "python",
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const raw = argv[i];
    const eq = raw.indexOf("=");
    const flag = raw.startsWith("--") && eq > 0 ? raw.slice(0, eq) : raw;
    const inline = raw.startsWith("--") && eq > 0 ? raw.slice(eq + 1) : undefined;
    const value = (): string => {
      const v = inline ?? argv[++i];
      if (v === undefined || v.startsWith("--")) throw new Error(`Option ${flag} needs a value. Add one after ${flag}.`);
      return v;
    };
    if (flag === "--help" || flag === "-h") args.help = true;
    else if (flag === "--docker") args.mode = "docker";
    else if (flag === "--native") args.mode = "native";
    else if (flag === "--out") args.out = path.resolve(value());
    else if (flag === "--work-dir") args.workDir = value();
    else if (flag === "--python") args.python = value();
    else if ((COMPOSITE_FLAGS as readonly string[]).includes(flag)) {
      const v = value();
      args.composite.push(flag, v);
      if (flag === "--scenes") args.scenes = v;
    } else {
      throw new Error(`Unknown option ${raw}. Run with --help to see the options.`);
    }
  }
  return args;
}

export interface Zoom14Grid {
  /** Metres per pixel at zoom 14. */
  resolution: number;
  /** minx, miny, maxx, maxy in EPSG:3857, snapped outward to the zoom 14 tile grid. */
  extent: [number, number, number, number];
  /** Tiles across and down at zoom 14. */
  tilesX: number;
  tilesY: number;
}

function mercator(lon: number, lat: number): [number, number] {
  const x = (lon * ORIGIN_SHIFT) / 180;
  const y = (Math.log(Math.tan(((90 + lat) * Math.PI) / 360)) * 6378137);
  return [x, y];
}

/** Resolution of zoom 14 and the bounding box snapped to its tile grid (design step 7). */
export function zoom14Grid(bbox: readonly [number, number, number, number] = IMAGERY_BBOX): Zoom14Grid {
  const resolution = (2 * ORIGIN_SHIFT) / (TILE_SIZE * 2 ** MAX_ZOOM);
  const tile = resolution * TILE_SIZE;
  const [x0, y0] = mercator(bbox[0], bbox[1]);
  const [x1, y1] = mercator(bbox[2], bbox[3]);
  const col0 = Math.floor((x0 + ORIGIN_SHIFT) / tile);
  const col1 = Math.ceil((x1 + ORIGIN_SHIFT) / tile);
  const row0 = Math.floor((y0 + ORIGIN_SHIFT) / tile);
  const row1 = Math.ceil((y1 + ORIGIN_SHIFT) / tile);
  return {
    resolution,
    extent: [-ORIGIN_SHIFT + col0 * tile, -ORIGIN_SHIFT + row0 * tile, -ORIGIN_SHIFT + col1 * tile, -ORIGIN_SHIFT + row1 * tile],
    tilesX: col1 - col0,
    tilesY: row1 - row0,
  };
}

export interface Command {
  id: "composite" | "warp" | "translate" | "overviews" | "convert";
  label: string;
  cmd: string;
  args: string[];
}

export interface BuildPlan {
  /** In run order: composite, warp, translate, overviews. */
  commands: Command[];
  /** Runs after the metadata rows are written. */
  convert: Command;
  paths: {
    workDir: string;
    composite: string;
    report: string;
    warped: string;
    mbtiles: string;
    out: string;
    tmpOut: string;
  };
  grid: Zoom14Grid;
}

/** Path for a command line: relative to the repository root with forward slashes when inside it, else absolute. */
function commandPath(p: string, root: string): string {
  const abs = path.resolve(root, p);
  const rel = path.relative(root, abs);
  return rel && !rel.startsWith("..") && !path.isAbsolute(rel) ? rel.split(path.sep).join("/") : abs;
}

/** Overview factors 2, 4, ... 2^14 that take zoom 14 down to zoom 0. */
export function overviewFactors(): number[] {
  return Array.from({ length: MAX_ZOOM - MIN_ZOOM }, (_, i) => 2 ** (i + 1));
}

/** The ordered external commands of the build (Req 26.14, 26.15). Pure: nothing is run or read. */
export function planBuild(args: BuildArgs, root: string = process.cwd()): BuildPlan {
  const grid = zoom14Grid();
  const workDir = commandPath(args.workDir, root);
  const composite = `${workDir}/composite.tif`;
  const warped = `${workDir}/warped-3857.tif`;
  const mbtiles = `${workDir}/trinidad-imagery.mbtiles`;
  const out = path.resolve(root, args.out);
  const tmpOut = path.join(path.dirname(out), `${path.basename(out, path.extname(out))}.tmp.pmtiles`);
  const [minx, miny, maxx, maxy] = grid.extent;

  const commands: Command[] = [
    {
      id: "composite",
      label: "Build the composite from Sentinel-2 scenes",
      cmd: args.python,
      args: ["scripts/imagery/build_composite.py", "--out-dir", workDir, ...args.composite],
    },
    {
      id: "warp",
      label: "Reproject to Web Mercator at the zoom 14 resolution",
      cmd: "gdalwarp",
      args: [
        "-overwrite", "-t_srs", "EPSG:3857", "-r", "bilinear",
        "-tr", String(grid.resolution), String(grid.resolution),
        "-te", String(minx), String(miny), String(maxx), String(maxy),
        "-ot", "Byte", "-of", "GTiff", "-co", "TILED=YES", "-co", "COMPRESS=DEFLATE",
        composite, warped,
      ],
    },
    {
      id: "translate",
      label: "Cut zoom 14 JPEG tiles into MBTiles",
      cmd: "gdal_translate",
      args: ["-of", "MBTILES", "-co", "TILE_FORMAT=JPEG", "-co", `QUALITY=${JPEG_QUALITY}`, warped, mbtiles],
    },
    {
      id: "overviews",
      label: "Add zoom 13 down to 0 with average resampling",
      cmd: "gdaladdo",
      args: ["-r", "average", mbtiles, ...overviewFactors().map(String)],
    },
  ];
  const convert: Command = {
    id: "convert",
    label: "Convert MBTiles to PMTiles",
    cmd: "pmtiles",
    args: ["convert", mbtiles, commandPath(tmpOut, root)],
  };
  return {
    commands,
    convert,
    paths: { workDir, composite, report: `${workDir}/composite-report.json`, warped, mbtiles, out, tmpOut },
    grid,
  };
}

/** `docker run` line for one command, with the repository mounted at /work. */
export function dockerCommand(c: Command, root: string, uid?: number, gid?: number): { cmd: string; args: string[] } {
  const user = uid !== undefined && gid !== undefined ? ["--user", `${uid}:${gid}`] : [];
  return { cmd: "docker", args: ["run", "--rm", ...user, "-v", `${root}:/work`, "-w", "/work", DOCKER_IMAGE, c.cmd, ...c.args] };
}

/** Docker sees only the repository. Returns a message when a path of the plan lies outside it. */
export function dockerPathProblem(plan: BuildPlan, args: BuildArgs, root: string): string | null {
  const inside = (p: string) => {
    const rel = path.relative(root, path.resolve(root, p));
    return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
  };
  const checks: Array<[string, string]> = [["--out", plan.paths.out], ["--work-dir", args.workDir]];
  const cache = args.composite.indexOf("--cache");
  if (cache >= 0) checks.push(["--cache", args.composite[cache + 1]]);
  if (args.scenes) checks.push(["--scenes", args.scenes]);
  for (const [flag, p] of checks) {
    if (!inside(p)) return `Option ${flag} points to ${p}, outside the repository. Docker sees only the repository, so choose a path inside it or use --native.`;
  }
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// Prerequisites (Req 26.1)

/** Returns true when running the command exits with status 0. */
export type Probe = (cmd: string, args: string[]) => boolean;

export function nativeProblems(probe: Probe, python = "python"): string[] {
  const problems: string[] = [];
  if (!probe(python, ["--version"])) {
    problems.push(`Python was not found as "${python}". Install Python 3.12 or later, or pass --python <command>.`);
  } else if (!probe(python, ["-c", "import pystac_client, rasterio, numpy"])) {
    problems.push(
      `The Python packages pystac_client, rasterio and numpy are not all installed for "${python}". ` +
        "Create a virtual environment and run: pip install -r scripts/imagery/requirements.txt",
    );
  }
  for (const tool of ["gdalwarp", "gdal_translate", "gdaladdo"]) {
    if (!probe(tool, ["--version"])) problems.push(`The GDAL command "${tool}" was not found. Install GDAL 3.x so that its tools are on the PATH.`);
  }
  if (!probe("pmtiles", ["version"])) {
    problems.push('The "pmtiles" command was not found. Install go-pmtiles from https://github.com/protomaps/go-pmtiles/releases (see docs/basemap.md for the pinned version).');
  }
  return problems;
}

export function dockerProblems(probe: Probe): string[] {
  return probe("docker", ["version", "--format", "{{.Server.Version}}"])
    ? []
    : ["Docker was not found, or its engine is not running. Start Docker Desktop, or install the native tools."];
}

export type ModeChoice = { ok: true; mode: "native" | "docker" } | { ok: false; message: string };

/** Decide where the commands run. `auto` prefers this PC's tools and falls back to Docker. */
export function chooseMode(requested: Mode, probe: Probe, python = "python"): ModeChoice {
  if (requested === "docker") {
    const p = dockerProblems(probe);
    return p.length === 0 ? { ok: true, mode: "docker" } : { ok: false, message: p.join("\n") };
  }
  const native = nativeProblems(probe, python);
  if (requested === "native") {
    return native.length === 0 ? { ok: true, mode: "native" } : { ok: false, message: native.join("\n") };
  }
  if (native.length === 0) return { ok: true, mode: "native" };
  const docker = dockerProblems(probe);
  if (docker.length === 0) return { ok: true, mode: "docker" };
  return {
    ok: false,
    message: `The tools of this PC are incomplete and Docker is not available.\nThis PC:\n- ${native.join("\n- ")}\nDocker:\n- ${docker.join("\n- ")}`,
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Checks on the results

/** Req 26.14: the MBTiles file must hold zoom 14 as its top zoom, in the metadata and in the tiles. */
export function assertMaxZoom(metadataMaxZoom: number | null, tilesMaxZoom: number | null): void {
  if (tilesMaxZoom !== MAX_ZOOM || (metadataMaxZoom !== null && metadataMaxZoom !== MAX_ZOOM)) {
    throw new Error(
      `The MBTiles file has maxzoom ${metadataMaxZoom ?? "none"} in its metadata and ${tilesMaxZoom ?? "no"} as its highest tile zoom, ` +
        `not ${MAX_ZOOM}. Check the resolution of warped-3857.tif and the GDAL version, then rebuild.`,
    );
  }
}

export function assertMinZoom(tilesMinZoom: number | null): void {
  if (tilesMinZoom !== MIN_ZOOM) {
    throw new Error(`The MBTiles file has no zoom ${MIN_ZOOM} tile (lowest zoom ${tilesMinZoom ?? "none"}). The gdaladdo step did not reach zoom ${MIN_ZOOM}.`);
  }
}

/** Warning text when the measured luminance lies outside the design range (design, Marker legibility). Null when inside. */
export function luminanceWarning(p02: number, p98: number): string | null {
  const parts: string[] = [];
  if (p02 < IMAGERY_LUMINANCE.min) parts.push(`2nd percentile ${p02} is below ${IMAGERY_LUMINANCE.min}`);
  if (p98 > IMAGERY_LUMINANCE.max) parts.push(`98th percentile ${p98} is above ${IMAGERY_LUMINANCE.max}`);
  return parts.length === 0
    ? null
    : `Imagery luminance is outside the design range of IMAGERY_LUMINANCE (${parts.join("; ")}). Marker outline contrast may be too low; review src/design/tokens.ts.`;
}

export function formatMegabytes(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatDuration(ms: number): string {
  const total = Math.round(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0 ? `${h} h ${m} min ${s} s` : m > 0 ? `${m} min ${s} s` : `${s} s`;
}

// ---------------------------------------------------------------------------------------------------------------
// MBTiles and PMTiles access

function scalarNumber(row: Record<string, unknown> | undefined, key: string): number | null {
  const v = row?.[key];
  return typeof v === "number" ? v : typeof v === "bigint" ? Number(v) : null;
}

/** Highest and lowest tile zoom and the `maxzoom` metadata row of an MBTiles file. */
export function readMbtilesZooms(file: string): { tilesMin: number | null; tilesMax: number | null; metadataMax: number | null } {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const z = db.prepare("SELECT MIN(zoom_level) AS lo, MAX(zoom_level) AS hi FROM tiles").get() as Record<string, unknown> | undefined;
    const m = db.prepare("SELECT value FROM metadata WHERE name = 'maxzoom'").get() as Record<string, unknown> | undefined;
    const metaMax = m && m.value !== undefined && m.value !== null ? Number(m.value) : null;
    return { tilesMin: scalarNumber(z, "lo"), tilesMax: scalarNumber(z, "hi"), metadataMax: metaMax !== null && Number.isFinite(metaMax) ? metaMax : null };
  } finally {
    db.close();
  }
}

/** Replace the rows of the MBTiles `metadata` table with `rows` (Req 16.7, 26.16). Other rows stay. */
export function writeMbtilesMetadata(file: string, rows: Record<string, string>): void {
  const db = new DatabaseSync(file);
  try {
    db.exec("BEGIN");
    const del = db.prepare("DELETE FROM metadata WHERE name = ?");
    const ins = db.prepare("INSERT INTO metadata (name, value) VALUES (?, ?)");
    for (const [name, value] of Object.entries(rows)) {
      del.run(name);
      ins.run(name, value);
    }
    db.exec("COMMIT");
  } catch (err) {
    try {
      db.exec("ROLLBACK");
    } catch {
      /* no open transaction */
    }
    throw err;
  } finally {
    db.close();
  }
}

/** Keys that `pmtiles convert` moves into the PMTiles header, so they need not appear in the JSON metadata. */
const HEADER_KEYS: readonly TilesetMetadataKey[] = ["format", "bounds", "minzoom", "maxzoom"];

/**
 * The metadata check before the rename (design step 8): a v3 JPEG archive of zoom 0 to 14 whose JSON metadata holds the
 * written attribution and every other key of the Metadata table. Returns the problems, empty when the file is fine.
 */
export function verifyTileset(file: string, expected: Record<TilesetMetadataKey, string>): string[] {
  const buf = readFileSync(file);
  const parsed = parsePmtilesHeader(buf.subarray(0, PMTILES_HEADER_BYTES));
  if (!parsed.ok) return [`Output is not a usable PMTiles file: ${parsed.reason}.`];
  const h = parsed.header;
  const problems: string[] = [];
  if (!isRasterTileType(h.tileType) || h.tileType !== PMTILES_TILE_TYPE.jpeg) problems.push(`Tile type is ${h.tileType}, expected JPEG (${PMTILES_TILE_TYPE.jpeg}).`);
  if (h.minZoom !== MIN_ZOOM || h.maxZoom !== MAX_ZOOM) problems.push(`Zoom range is ${h.minZoom} to ${h.maxZoom}, expected ${MIN_ZOOM} to ${MAX_ZOOM}.`);
  let meta: Record<string, unknown> | null = null;
  try {
    const raw = buf.subarray(h.metadataOffset, h.metadataOffset + h.metadataLength);
    const text = h.internalCompression === PMTILES_COMPRESSION.gzip ? gunzipSync(raw) : raw;
    const json: unknown = JSON.parse(text.toString("utf8"));
    if (json && typeof json === "object" && !Array.isArray(json)) meta = json as Record<string, unknown>;
  } catch {
    /* reported below */
  }
  if (!meta) return [...problems, "The PMTiles metadata is missing or is not valid JSON."];
  for (const key of TILESET_METADATA_KEYS) {
    if (HEADER_KEYS.includes(key)) continue;
    if (meta[key] === undefined) problems.push(`Metadata key "${key}" is missing.`);
  }
  if (meta.attribution !== expected.attribution) problems.push(`Metadata attribution is ${JSON.stringify(meta.attribution)}, expected ${JSON.stringify(expected.attribution)}.`);
  return problems;
}

// ---------------------------------------------------------------------------------------------------------------
// Running

function probeCommand(cmd: string, args: string[]): boolean {
  return spawnSync(cmd, args, { stdio: "ignore" }).status === 0;
}

function runStep(c: Command, mode: "native" | "docker", root: string): void {
  console.log(`\n== ${c.label}\n   ${c.cmd} ${c.args.join(" ")}`);
  const line =
    mode === "docker"
      ? dockerCommand(c, root, process.getuid?.(), process.getgid?.())
      : { cmd: c.cmd, args: c.args };
  const r = spawnSync(line.cmd, line.args, { stdio: "inherit", cwd: root });
  if (r.error) throw new Error(`Could not start ${line.cmd}: ${r.error.message}`);
  if (r.status !== 0) throw new Error(`${c.label} failed with status ${r.status ?? "none"}. See the output above.`);
}

const USAGE = `Usage: npm run map:imagery -- --start YYYY-MM-DD --end YYYY-MM-DD [options]
  --start --end                Imagery Period (required unless --scenes holds it)
  --max-cloud <percent>        scene cloud cover limit (default 40)
  --min-scenes <n>             stop below this many scenes (default 5)
  --max-gap-percent <percent>  stop above this Residual Gap (default 1)
  --stac-url <url>             STAC API (default Element84 Earth Search)
  --scenes <file>              rebuild from a scenes.json, no search
  --collection <id>            sentinel-2-l2a (default) or sentinel-2-c1-l2a
  --licence-confirmed <name>   allow a collection outside the allowlist, naming its licence
  --cache <dir>                download cache (default .cache/imagery/windows)
  --out <file>                 target (default public/tiles/trinidad-imagery.pmtiles, or IMAGERY_TILES_PATH)
  --work-dir <dir>             intermediate files (default ${DEFAULT_WORK_DIR})
  --docker | --native          where the commands run (default: this PC if complete, else Docker)
  --python <command>           Python of the native mode (default python)`;

async function main(): Promise<void> {
  const started = Date.now();
  const root = process.cwd();
  let args: BuildArgs;
  try {
    args = parseBuildArgs(process.argv.slice(2));
  } catch (err) {
    console.error((err as Error).message);
    process.exit(2);
  }
  if (args.help) {
    console.log(USAGE);
    return;
  }
  const plan = planBuild(args, root);
  const choice = chooseMode(args.mode, probeCommand, args.python);
  if (!choice.ok) {
    console.error(`Prerequisites are missing.\n${choice.message}`);
    process.exit(1);
  }
  const mode = choice.mode;
  console.log(`Running the build ${mode === "docker" ? `in Docker (image ${DOCKER_IMAGE})` : "with the tools of this PC"}.`);

  let published = false;
  try {
    if (mode === "docker") {
      const problem = dockerPathProblem(plan, args, root);
      if (problem) throw new Error(problem);
      const build = spawnSync("docker", ["build", "-t", DOCKER_IMAGE, "scripts/imagery"], { stdio: "inherit", cwd: root });
      if (build.status !== 0) throw new Error("docker build of scripts/imagery failed. See the output above.");
    }
    mkdirSync(path.resolve(root, plan.paths.workDir), { recursive: true });
    mkdirSync(path.dirname(plan.paths.out), { recursive: true });

    const [composite, warp, translate, overviews] = plan.commands;
    runStep(composite, mode, root);
    const parsed: ParsedCompositeReport = parseCompositeReport(JSON.parse(readFileSync(path.resolve(root, plan.paths.report), "utf8")));
    console.log(
      `Composite: ${parsed.report.sceneCount} scenes, Residual Gap ${parsed.residualGapPercent} %, ${parsed.skippedScenes} scenes skipped.`,
    );
    const warning = luminanceWarning(parsed.luminanceP02, parsed.luminanceP98);
    if (warning) console.warn(`WARNING: ${warning}`);

    runStep(warp, mode, root);
    const mbtilesFile = path.resolve(root, plan.paths.mbtiles);
    rmSync(mbtilesFile, { force: true });
    runStep(translate, mode, root);
    const afterTranslate = readMbtilesZooms(mbtilesFile);
    assertMaxZoom(afterTranslate.metadataMax, afterTranslate.tilesMax);
    runStep(overviews, mode, root);
    assertMinZoom(readMbtilesZooms(mbtilesFile).tilesMin);

    const info: BuildInfo = {
      name: TILESET_NAME,
      bounds: [...IMAGERY_BBOX],
      minZoom: MIN_ZOOM,
      maxZoom: MAX_ZOOM,
      bytes: statSync(mbtilesFile).size,
      buildDate: new Date().toISOString().slice(0, 10),
      stretch: parsed.stretch,
      toolVersions: parsed.toolVersions,
      luminanceP02: parsed.luminanceP02,
      luminanceP98: parsed.luminanceP98,
    };
    const rows = buildTilesetMetadata(parsed.report, info);
    writeMbtilesMetadata(mbtilesFile, rows);
    console.log(`\n== Wrote ${Object.keys(rows).length} metadata rows into ${plan.paths.mbtiles}`);

    rmSync(plan.paths.tmpOut, { force: true });
    runStep(plan.convert, mode, root);
    const size = statSync(plan.paths.tmpOut).size;
    const gate = checkTilesetSize(size);
    if (!gate.ok) throw new Error(gate.message);
    const problems = verifyTileset(plan.paths.tmpOut, rows);
    if (problems.length > 0) throw new Error(`The converted file failed the metadata check:\n- ${problems.join("\n- ")}`);
    try {
      renameSync(plan.paths.tmpOut, plan.paths.out);
    } catch (err) {
      throw new Error(`Could not replace ${plan.paths.out}: ${(err as Error).message}. Stop programs that hold the file open and run the rename again, or copy ${plan.paths.tmpOut} onto it.`);
    }
    published = true;
    console.log(`\nSatellite tileset written to ${plan.paths.out}`);
    console.log(`Size ${formatMegabytes(size)} (${size} bytes), run time ${formatDuration(Date.now() - started)}.`);
  } catch (err) {
    console.error(`\n${(err as Error).message}`);
    if (!published && existsSync(plan.paths.tmpOut)) rmSync(plan.paths.tmpOut, { force: true });
    console.error(`Run time ${formatDuration(Date.now() - started)}. The target ${plan.paths.out} was not changed.`);
    process.exit(1);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  void main();
}
