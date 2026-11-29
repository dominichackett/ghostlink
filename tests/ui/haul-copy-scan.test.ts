import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Static copy scan (haul-cubic-yards Req 10.7): user-facing text of a dump haul or a stockpile has no unit `t`, and
// not the words "tonnage", "tonnes" or "scale". Scans the string literals (comments removed) and the JSX text of the
// copy module and of the UI components. Internal identifiers that keep their names (Req 10.5) are skipped.
const ROOT = path.resolve(__dirname, "../..");
const SCAN_DIRS = ["src/copy", "src/app", "src/driver", "src/dashboard", "src/ui"];
const FILE = /\.(?:ts|tsx)$/;
/** Files whose copy is not about a haul or a stockpile. The style guide shows a "TYPE SCALE" of fonts. */
const EXEMPT_FILES = new Set(["src/copy/styleguide.ts"]);
/** Identifiers that reach storage or the wire (Req 10.5). */
const IDENTIFIERS = new Set(["TONNAGE", "TONNAGE_REVIEW", "tonnage", "tonnage_log", "tonnage_corrections", "newTonnage", "minTons", "maxTons", "nominalTons", "lowStockTons"]);
/** Literals that are ids or markup, not copy: the `scale` column id keeps the wire field `scaleTicket` (Req 10.5). */
const ALLOWED_LITERALS: Record<string, readonly string[]> = { "src/dashboard/panels/TonnageLog.tsx": ["scale"] };
const MARKUP = /^\s*(?:translate|scale|rotate)\(|\)\s*scale\(|^\/api\//;
const BANNED_WORD = /\b(?:tonnes?|tonnage|scale)\b/i;
/** A quantity followed by the unit `t`: `18.5 t`, `18.5\u00A0t`, `18.5t`. */
const TONNE_UNIT = /(?<![\d.])\d+(?:\.\d+)?(?:\s|\\u00A0|\u00A0)*t\b/;

/** Removes comments and returns the string and template literals of a source text. */
export function stringLiterals(source: string): string[] {
  const out: string[] = [];
  let i = 0;
  while (i < source.length) {
    const c = source[i]!;
    const next = source[i + 1];
    if (c === "/" && next === "/") {
      while (i < source.length && source[i] !== "\n") i++;
    } else if (c === "/" && next === "*") {
      const end = source.indexOf("*/", i + 2);
      i = end < 0 ? source.length : end + 2;
    } else if (c === '"' || c === "'" || c === "`") {
      let j = i + 1;
      let text = "";
      while (j < source.length && source[j] !== c) {
        if (source[j] === "\\") { text += source[j]! + (source[j + 1] ?? ""); j += 2; continue; }
        if (c !== "`" && source[j] === "\n") break;
        text += source[j]!;
        j++;
      }
      out.push(text);
      i = j + 1;
    } else i++;
  }
  return out;
}

/** Text between JSX tags, for example `<span>Scale</span>`. Comments are removed first. */
export function jsxTexts(source: string): string[] {
  const bare = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  return [...bare.matchAll(/>([^<>{}=;\n]*[A-Za-z][^<>{}=;\n]*)</g)].map((m) => m[1]!);
}

function isIdentifier(text: string): boolean {
  if (IDENTIFIERS.has(text)) return true;
  return !/\s/.test(text) && /^[\w./:-]+$/.test(text) && /[_./:]|^[a-z]+[A-Z]/.test(text);
}

/** The banned wording of one literal, or null. */
export function offence(text: string): string | null {
  if (isIdentifier(text) || MARKUP.test(text)) return null;
  const word = BANNED_WORD.exec(text);
  if (word) return word[0];
  const unit = TONNE_UNIT.exec(text);
  return unit ? unit[0] : null;
}

function walk(dir: string, out: string[] = []): string[] {
  const abs = path.join(ROOT, dir);
  if (!fs.existsSync(abs)) return out;
  for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) walk(rel, out);
    else if (FILE.test(entry.name) && !/\.(?:test|d)\.tsx?$/.test(entry.name)) out.push(rel);
  }
  return out;
}

describe("haul copy scan (Req 10.7)", () => {
  it("finds the banned wording in literals and JSX text", () => {
    expect(offence("Net tonnage")).toBe("tonnage");
    expect(offence("Scale ticket number")).toBe("Scale");
    expect(offence("Delivered 18.5 t to the plant")).toBe("18.5 t");
    expect(offence("Delivered 18.5\\u00A0t")).toBe("18.5\\u00A0t");
    expect(offence("Total tonnes")).toBe("tonnes");
    expect(offence("18.5 yd³")).toBeNull();
    expect(offence("Reported 6.0 m³ of concrete")).toBeNull();
  });

  it("skips internal identifiers", () => {
    for (const id of ["TONNAGE", "TONNAGE_REVIEW", "tonnage_log", "/api/tonnage", "newTonnage", "lowStockTons"]) expect(offence(id), id).toBeNull();
  });

  it("ignores comments and reads strings, templates and JSX text", () => {
    const src = '// tonnage here\n/* scale */ const a = "haul volume"; const b = `Net ${x} tonnes`; const c = <b>Scale</b>;';
    expect(stringLiterals(src)).toEqual(["haul volume", "Net ${x} tonnes"]);
    expect(jsxTexts(src)).toEqual(["Scale"]);
  });

  it("scans a real set of files", () => {
    expect(SCAN_DIRS.flatMap((d) => walk(d)).length).toBeGreaterThan(40);
  });

  it("has no tonne unit, tonnage or scale in the user-facing copy of the apps", () => {
    const offenders: string[] = [];
    for (const rel of SCAN_DIRS.flatMap((d) => walk(d))) {
      if (EXEMPT_FILES.has(rel)) continue;
      const source = fs.readFileSync(path.join(ROOT, rel), "utf8");
      const texts = [...stringLiterals(source), ...(rel.endsWith(".tsx") ? jsxTexts(source) : [])];
      for (const text of texts) {
        const hit = ALLOWED_LITERALS[rel]?.includes(text) ? null : offence(text);
        if (hit) offenders.push(`${rel}: "${hit}" in "${text.slice(0, 80)}"`);
      }
    }
    expect(offenders, offenders.join("\n")).toEqual([]);
  });
});
