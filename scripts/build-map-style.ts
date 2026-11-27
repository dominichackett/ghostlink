/**
 * Writes the four style files in public/map/ (style-dark.json, style-light.json, style-satellite.json and
 * style-hybrid.json) and the SDF glyph ranges in public/map/glyphs/ (Req 17.5, 17.10, 44.4, 47.1, 47.2).
 * Everything is generated from the design tokens and the self-hosted fonts, so it runs offline.
 * `--check` fails with exit code 1 when a style file is out of date.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { MAP_STYLE_BUILDS, serializeMapStyle, styleFile } from "../src/design/map-style";
import { GLYPH_FONTS, writeGlyphRanges } from "./map-glyphs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const mapDir = resolve(root, "public/map");
const check = process.argv.includes("--check");

let stale = false;
mkdirSync(mapDir, { recursive: true });
for (const { kind, theme } of MAP_STYLE_BUILDS) {
  const target = resolve(mapDir, styleFile(kind, theme));
  const next = serializeMapStyle(kind, theme);
  if (check) {
    const current = existsSync(target) ? readFileSync(target, "utf8").replace(/\r\n/g, "\n") : "";
    if (current !== next) {
      console.error(`${target} is out of date. Run \`npm run map:style\`.`);
      stale = true;
    }
  } else {
    writeFileSync(target, next, "utf8");
    console.log(`Wrote ${target}`);
  }
}

if (check) {
  if (stale) process.exit(1);
  console.log("Map styles are up to date.");
} else {
  const glyphsDir = resolve(mapDir, "glyphs");
  (async () => {
    for (const font of GLYPH_FONTS) {
      const files = await writeGlyphRanges(font, resolve(root, "assets/fonts"), glyphsDir);
      console.log(`Wrote ${files.length} glyph ranges for ${font.stack}`);
    }
  })().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
