import { describe, expect, it } from "vitest";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const root = join(__dirname, "..", "..");
const fontDir = join(root, "assets", "fonts");

const FILES = [
  "IBMPlexSans-400.woff2",
  "IBMPlexSans-500.woff2",
  "IBMPlexSans-600.woff2",
  "IBMPlexSans-700.woff2",
  "IBMPlexMono-400.woff2",
  "IBMPlexMono-500.woff2",
  "IBMPlexMono-700.woff2",
];

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

describe("self-hosted fonts (Req 42.11, 43.1, 43.4)", () => {
  it("has every woff2 file and the OFL texts", () => {
    for (const f of FILES) {
      const p = join(fontDir, f);
      expect(existsSync(p), f).toBe(true);
      expect(readFileSync(p).subarray(0, 4).toString("ascii"), f).toBe("wOF2");
    }
    for (const f of ["OFL-IBMPlexSans.txt", "OFL-IBMPlexMono.txt"]) {
      expect(readFileSync(join(fontDir, f), "utf8")).toContain("SIL Open Font License");
    }
  });

  const sources = walk(join(root, "src")).filter((p) => /\.(css|tsx?)$/.test(p) && !p.endsWith(".test.ts"));

  it("references no third-party font host", () => {
    for (const p of sources) {
      const text = readFileSync(p, "utf8");
      expect(text, p).not.toMatch(/fonts\.googleapis\.com|fonts\.gstatic\.com/);
    }
  });

  it("uses next/font/local as the only font loader", () => {
    for (const p of sources) {
      const text = readFileSync(p, "utf8");
      expect(text, p).not.toMatch(/next\/font\/google|@fontsource|@font-face/);
    }
    expect(readFileSync(join(root, "src", "design", "fonts.ts"), "utf8")).toContain("next/font/local");
  });

  it("wires both font variables into the root layout", () => {
    const layout = readFileSync(join(root, "src", "app", "layout.tsx"), "utf8");
    expect(layout).toContain("plexSans.variable");
    expect(layout).toContain("plexMono.variable");
    expect(layout).toContain("tokens.css");
    expect(layout).toContain("global.css");
  });
});
