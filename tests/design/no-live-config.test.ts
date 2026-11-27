import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Static scan (ghostlink-admin-maps Req 14.4): no file under tests/ and no src/**/*.test.ts file imports the Seed File,
// except tests/config/seed.test.ts. Tests use tests/fixtures/test-config.ts, so a change to the live configuration cannot
// break them.

const ROOT = path.resolve(__dirname, "../..");
const ALLOWED = new Set(["tests/config/seed.test.ts"]);
/** Built from two pieces so that this file does not contain the specifier it looks for. */
const SEED = "config/" + "system-config";
const SEED_SPECIFIER = new RegExp(`${SEED}$`);
const SOURCE_FILE = /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;
const SKIP_DIRS = new Set(["node_modules", ".next", ".cache", "test-results", "playwright-report"]);

/** Module specifiers named by static imports, re-exports, dynamic imports, require calls and vi.mock. */
function specifiersOf(source: string): string[] {
  const out: string[] = [];
  const patterns = [
    /\b(?:import|export)\b[^;'"`]*?\bfrom\s*(['"`])([^'"`]+)\1/g,
    /\bimport\s*(['"`])([^'"`]+)\1/g,
    /\b(?:import|require)\s*\(\s*(['"`])([^'"`]+)\1\s*\)/g,
    /\bvi\.(?:mock|doMock|importActual)\s*\(\s*(['"`])([^'"`]+)\1/g,
  ];
  for (const re of patterns) for (const m of source.matchAll(re)) out.push(m[2]!);
  return out;
}

function importsSeedFile(source: string): boolean {
  return specifiersOf(source).some((s) => SEED_SPECIFIER.test(s.replace(/\.(?:ts|js)$/, "")));
}

function walk(dir: string, keep: (rel: string) => boolean, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) walk(path.join(dir, entry.name), keep, out);
    } else if (SOURCE_FILE.test(entry.name)) {
      const rel = path.relative(ROOT, path.join(dir, entry.name)).split(path.sep).join("/");
      if (keep(rel)) out.push(rel);
    }
  }
  return out;
}

describe("no test imports the live configuration (Req 14.4)", () => {
  it("detects every import form", () => {
    expect(importsSeedFile(`import { systemConfig } from "../../${SEED}";`)).toBe(true);
    expect(importsSeedFile(`import systemConfig from '../../../${SEED}.ts'`)).toBe(true);
    expect(importsSeedFile(`export { systemConfig } from "../${SEED}";`)).toBe(true);
    expect(importsSeedFile(`const c = await import("../../${SEED}");`)).toBe(true);
    expect(importsSeedFile(`const c = require("../../${SEED}");`)).toBe(true);
    expect(importsSeedFile(`import "../../${SEED}";`)).toBe(true);
    expect(importsSeedFile(`vi.mock("../../${SEED}", () => ({}));`)).toBe(true);
    expect(importsSeedFile(`import {\n  a,\n  b,\n} from "../../${SEED}";`)).toBe(true);
  });

  it("ignores comments, strings that are not imports, and other modules", () => {
    expect(importsSeedFile(`// reads ${SEED} at start`)).toBe(false);
    expect(importsSeedFile(`const msg = "Fix ${SEED}.ts and restart";`)).toBe(false);
    expect(importsSeedFile(`import { testConfig } from "../fixtures/test-config";`)).toBe(false);
    expect(importsSeedFile(`import { validateConfig } from "../../config/config-schema";`)).toBe(false);
  });

  it("finds the test files to scan", () => {
    expect(walk(path.join(ROOT, "tests"), () => true).length).toBeGreaterThan(50);
    expect(fs.existsSync(path.join(ROOT, "tests/config/seed.test.ts"))).toBe(true);
  });

  it("no file under tests/ or src/**/*.test.ts imports the Seed File, except tests/config/seed.test.ts", () => {
    const files = [
      ...walk(path.join(ROOT, "tests"), () => true),
      ...walk(path.join(ROOT, "src"), (rel) => /\.test\.[cm]?[jt]sx?$/.test(rel)),
    ];
    const offenders = files.filter((rel) => !ALLOWED.has(rel) && importsSeedFile(fs.readFileSync(path.join(ROOT, rel), "utf8")));
    expect(offenders, `Use tests/fixtures/test-config.ts instead of the Seed File in: ${offenders.join(", ")}`).toEqual([]);
  });
});
