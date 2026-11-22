/**
 * Build and verify the Trinidad and Tobago PMTiles basemap (Req 47.1, 47.2).
 *
 * The file is not committed to git. It is served by server.ts at /tiles/trinidad.pmtiles
 * from TILES_PATH (default public/tiles/trinidad.pmtiles).
 *
 * Procedure (needs internet once, then the map works offline on the LAN):
 *   1. Install Java 21+ and download planetiler.jar from https://github.com/onthegomap/planetiler/releases
 *      into .cache/planetiler.jar (or set PLANETILER_JAR).
 *   2. Run `npx tsx scripts/fetch-tiles.ts`. It runs Planetiler on the Geofabrik extract
 *      `trinidad-and-tobago` (an OpenStreetMap extract) for zoom 0 to 15 and writes the output file.
 *   3. The script prints the SHA-256 of the result. Record it in TILES_SHA256 (env) or in
 *      `<output>.sha256`. Later runs with `--verify` check the file against it.
 *
 * Usage:
 *   npx tsx scripts/fetch-tiles.ts            build, then verify if a checksum is recorded
 *   npx tsx scripts/fetch-tiles.ts --verify   verify only
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defaultTilesPath } from "../src/server/static-tiles";

export const PLANETILER_AREA = "trinidad-and-tobago";
export const MIN_ZOOM = 0;
export const MAX_ZOOM = 15;

export function planetilerArgs(jar: string, output: string): string[] {
  return [
    "-jar",
    jar,
    "--download",
    `--area=${PLANETILER_AREA}`,
    `--minzoom=${MIN_ZOOM}`,
    `--maxzoom=${MAX_ZOOM}`,
    `--output=${output}`,
    "--force",
  ];
}

export function sha256File(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    createReadStream(file)
      .on("data", (chunk) => hash.update(chunk))
      .on("error", reject)
      .on("end", () => resolve(hash.digest("hex")));
  });
}

function expectedChecksum(output: string): string | undefined {
  const fromEnv = process.env.TILES_SHA256?.trim();
  if (fromEnv) return fromEnv.toLowerCase();
  const file = `${output}.sha256`;
  if (existsSync(file)) return readFileSync(file, "utf8").trim().split(/\s+/)[0]?.toLowerCase();
  return undefined;
}

async function verify(output: string): Promise<boolean> {
  if (!existsSync(output)) {
    console.error(`Tileset ${output} is missing. Run scripts/fetch-tiles.ts without --verify to build it.`);
    return false;
  }
  const actual = await sha256File(output);
  const expected = expectedChecksum(output);
  if (!expected) {
    console.log(`SHA-256 ${actual}\nNo checksum is recorded. Set TILES_SHA256 or write it to ${output}.sha256.`);
    return true;
  }
  if (expected !== actual) {
    console.error(`Tileset ${output} checksum mismatch. Expected ${expected}, got ${actual}. Rebuild the file.`);
    return false;
  }
  console.log(`Tileset ${output} matches SHA-256 ${actual}.`);
  return true;
}

async function main(): Promise<void> {
  const output = defaultTilesPath();
  if (!process.argv.includes("--verify")) {
    const jar = process.env.PLANETILER_JAR ?? path.resolve(".cache", "planetiler.jar");
    if (!existsSync(jar)) {
      console.error(`Planetiler jar not found at ${jar}. Download it (see the header of this script) or set PLANETILER_JAR.`);
      process.exit(1);
    }
    mkdirSync(path.dirname(output), { recursive: true });
    const r = spawnSync("java", planetilerArgs(jar, output), { stdio: "inherit" });
    if (r.status !== 0) {
      console.error("Planetiler failed. Check the Java version (21 or later) and the output above.");
      process.exit(r.status ?? 1);
    }
    if (!expectedChecksum(output)) writeFileSync(`${output}.sha256`, `${await sha256File(output)}\n`);
  }
  process.exit((await verify(output)) ? 0 : 1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  void main();
}
