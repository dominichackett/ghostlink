import { RuleTester } from "eslint";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import tsParser from "@typescript-eslint/parser";
import plugin from "../../eslint-rules/index.mjs";
import { findDisallowedPublicFiles, findDisallowedRoutes, isAllowedRoute } from "../../eslint-rules/checks.mjs";
import { containsEmoji } from "../../eslint-rules/util.mjs";

RuleTester.describe = describe;
RuleTester.it = it;

const tester = new RuleTester({
  languageOptions: {
    parser: tsParser,
    ecmaVersion: 2022,
    sourceType: "module",
    parserOptions: { ecmaFeatures: { jsx: true } },
  },
});

const app = "src/ui/Panel/Panel.tsx";

tester.run("no-raw-visuals", plugin.rules["no-raw-visuals"], {
  valid: [
    { code: 'const a = "var(--surface)";', filename: app },
    { code: "const s = { fontSize: 0 };", filename: app },
    { code: 'const c = "#ff0000";', filename: "src/design/tokens.ts" },
    { code: "const x = <div className={styles.panel} />;", filename: app },
  ],
  invalid: [
    { code: 'const c = "#1a2b3c";', filename: app, errors: [{ messageId: "colour" }] },
    { code: 'const c = "rgb(1, 2, 3)";', filename: app, errors: [{ messageId: "colour" }] },
    { code: 'const g = "linear-gradient(red, blue)";', filename: app, errors: [{ messageId: "gradient" }] },
    { code: "const x = <div style={{ top: 1 }} />;", filename: app, errors: [{ messageId: "inlineStyle" }] },
    { code: 'const s = { fontFamily: "var(--font-sans)" };', filename: app, errors: [{ messageId: "fontFamily" }] },
    { code: "const s = { fontSize: 14 };", filename: app, errors: [{ messageId: "rawSize" }] },
    { code: 'const s = { borderRadius: "4px" };', filename: app, errors: [{ messageId: "rawSize" }] },
    { code: 'const s = { boxShadow: "0 2px 8px black" };', filename: app, errors: [{ messageId: "rawSize" }] },
  ],
});

tester.run("no-emoji", plugin.rules["no-emoji"], {
  valid: [
    { code: 'const a = "18.5 t";', filename: app },
    { code: 'const a = "\u00A9 OpenStreetMap contributors";', filename: app },
    { code: "const x = <p>Loaded</p>;", filename: app },
  ],
  invalid: [
    { code: 'const a = "Done \u{1F69A}";', filename: app, errors: [{ messageId: "emoji" }] },
    { code: "const a = `ok \u2705`;", filename: app, errors: [{ messageId: "emoji" }] },
    { code: "const x = <p>\u{1F680} Go</p>;", filename: app, errors: [{ messageId: "emoji" }] },
    { code: 'const a = "x\uFE0F";', filename: app, errors: [{ messageId: "emoji" }] },
  ],
});

tester.run("no-placeholder-copy", plugin.rules["no-placeholder-copy"], {
  valid: [
    { code: "const x = <p>Ticket 10482 is undelivered.</p>;", filename: app },
    { code: 'const sampleRate = "48000";', filename: app },
    { code: 'export const T = { ticket: "ticket" };', filename: "src/copy/terms.ts" },
  ],
  invalid: [
    { code: "const x = <p>Lorem ipsum dolor</p>;", filename: app, errors: [{ messageId: "banned" }] },
    { code: "const x = <h1>Welcome back</h1>;", filename: app, errors: [{ messageId: "banned" }] },
    { code: "const x = <button>Get started</button>;", filename: app, errors: [{ messageId: "banned" }] },
    { code: 'const x = <input placeholder="Search" />;', filename: app, errors: [{ messageId: "attribute" }] },
    { code: 'const x = <a title="mail john@example.com" />;', filename: app, errors: [{ messageId: "banned" }] },
    { code: 'export const M = { a: "John Doe" };', filename: "src/copy/terms.ts", errors: [{ messageId: "banned" }] },
    { code: 'export const M = { a: "Sample ticket" };', filename: "src/copy/terms.ts", errors: [{ messageId: "banned" }] },
  ],
});

tester.run("icon-registry-only", plugin.rules["icon-registry-only"], {
  valid: [
    { code: 'import { Truck } from "lucide-react";', filename: "src/ui/icons/registry.ts" },
    { code: 'import { Icon } from "@/ui/icons/Icon";', filename: app },
  ],
  invalid: [
    { code: 'import { Truck } from "lucide-react";', filename: app, errors: [{ messageId: "icon" }] },
    { code: 'import Truck from "lucide-react/icons/truck";', filename: app, errors: [{ messageId: "icon" }] },
    { code: 'export { X } from "react-icons/fa";', filename: app, errors: [{ messageId: "icon" }] },
  ],
});

tester.run("no-shadcn-imports", plugin.rules["no-shadcn-imports"], {
  valid: [{ code: 'import { Button } from "@/ui/Button/Button";', filename: app }],
  invalid: [
    { code: 'import { Button } from "@/components/ui/button";', filename: app, errors: [{ messageId: "shadcn" }] },
    { code: 'import { Card } from "../components/ui";', filename: app, errors: [{ messageId: "shadcn" }] },
  ],
});

describe("emoji pattern", () => {
  it("detects pictographs and variation selectors but not text symbols", () => {
    expect(containsEmoji("\u{1F69A}")).toBe(true);
    expect(containsEmoji("a\uFE0F")).toBe(true);
    expect(containsEmoji("\u00A9 2026, 12.5 m\u00B3, TTD 12.50")).toBe(false);
  });
});

describe("route allowlist", () => {
  it("accepts the allowed routes and rejects others", () => {
    for (const r of ["/", "/driver", "/dashboard", "/dashboard/settings", "/styleguide", "/api/health", "/api/tickets/1"]) {
      expect(isAllowedRoute(r)).toBe(true);
    }
    for (const r of ["/landing", "/welcome", "/about", "/apix"]) expect(isAllowedRoute(r)).toBe(false);
  });

  it("finds no disallowed route in src/app", () => {
    expect(findDisallowedRoutes(join(process.cwd(), "src", "app"))).toEqual([]);
  });

  it("reports a stray landing route", () => {
    const dir = mkdtempSync(join(tmpdir(), "gl-app-"));
    mkdirSync(join(dir, "landing"));
    writeFileSync(join(dir, "landing", "page.tsx"), "");
    mkdirSync(join(dir, "(group)", "driver"), { recursive: true });
    writeFileSync(join(dir, "(group)", "driver", "page.tsx"), "");
    expect(findDisallowedRoutes(dir)).toEqual(["/landing"]);
  });
});

describe("public directory", () => {
  it("holds only fonts, tiles, glyphs and the map style", () => {
    expect(findDisallowedPublicFiles(join(process.cwd(), "public"))).toEqual([]);
  });

  it("reports images and scripts", () => {
    const dir = mkdtempSync(join(tmpdir(), "gl-public-"));
    mkdirSync(join(dir, "map", "glyphs"), { recursive: true });
    mkdirSync(join(dir, "tiles"));
    writeFileSync(join(dir, "map", "style-dark.json"), "{}");
    writeFileSync(join(dir, "map", "glyphs", "0-255.pbf"), "");
    writeFileSync(join(dir, "tiles", "trinidad.pmtiles"), "");
    writeFileSync(join(dir, "hero.png"), "");
    writeFileSync(join(dir, "tiles", "blob.svg"), "");
    expect(findDisallowedPublicFiles(dir).sort()).toEqual(["hero.png", "tiles/blob.svg"]);
  });
});
