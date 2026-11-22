import { describe, expect, it } from "vitest";
import stylelint from "stylelint";
import { isAllowedDeclaration } from "../../src/design/style-predicate";

const names = ["--color-text", "--space-3", "--radius-2", "--border-1", "--motion-fast", "--ease-standard", "--font-sans"];
const ok = (p: string, v: string) => isAllowedDeclaration(p, v, names);

describe("isAllowedDeclaration (Req 41.3, 41.6, 50.6)", () => {
  it("accepts token variables and the allowed keywords", () => {
    expect(ok("color", "var(--color-text)")).toBe(true);
    expect(ok("margin", "0")).toBe(true);
    expect(ok("background", "transparent")).toBe(true);
    expect(ok("border", "var(--border-1) solid var(--color-text)")).toBe(true);
    expect(ok("padding", "var(--space-3) auto")).toBe(true);
    expect(ok("transition", "opacity var(--motion-fast) var(--ease-standard)")).toBe(true);
    expect(ok("width", "320px")).toBe(true); // not a governed property
  });

  it("rejects raw values, gradients, blur and unknown tokens", () => {
    expect(ok("color", "#fff")).toBe(false);
    expect(ok("color", "rgb(0 0 0 / 0.5)")).toBe(false);
    expect(ok("background-color", "hsl(10 10% 10%)")).toBe(false);
    expect(ok("margin", "8px")).toBe(false);
    expect(ok("padding", "var(--space-3) 1rem")).toBe(false);
    expect(ok("background", "linear-gradient(red, blue)")).toBe(false);
    expect(ok("filter", "blur(4px)")).toBe(false);
    expect(ok("color", "var(--color-missing)")).toBe(false);
    expect(ok("color", "var(--color-text, #fff)")).toBe(false);
  });
});

async function lint(code: string, codeFilename: string) {
  const r = await stylelint.lint({ code, codeFilename, config: undefined, cwd: process.cwd() });
  return r.results[0].warnings.map((w) => w.rule);
}

describe("Stylelint token-only rules", () => {
  // Stylelint cold start loads the plugin set and takes ~21 s; whichever test runs first pays it.
  const SLOW = 60_000;
  const f = "src/ui/Panel.module.css";
  it("passes token-only CSS", async () => {
    expect(await lint(".a {\n  color: var(--color-text);\n  border-radius: var(--radius-2);\n}\n", f)).toEqual([]);
  }, SLOW);
  it("bans gradients, blur, raw radius, raw fonts and looping animation", async () => {
    const rules = await lint(
      ".a {\n  background: linear-gradient(red, blue);\n  backdrop-filter: blur(2px);\n  border-radius: 8px;\n  font-family: Arial;\n  animation-iteration-count: infinite;\n  width: 10px;\n}\n",
      f,
    );
    for (const r of [
      "ghostlink/no-gradient", "ghostlink/no-backdrop-filter", "ghostlink/radius-tokens",
      "ghostlink/font-family-tokens", "ghostlink/animation-iteration-limit", "ghostlink/no-raw-layout-units",
    ]) expect(rules).toContain(r);
  }, SLOW);
  it("limits --radius-lamp and box-shadow to their modules", async () => {
    const lamp = ".a {\n  border-radius: var(--radius-lamp);\n}\n";
    expect(await lint(lamp, "src/ui/StatusLamp.module.css")).toEqual([]);
    expect(await lint(lamp, f)).toContain("ghostlink/radius-tokens");
    const shadow = ".a {\n  box-shadow: var(--elevation-overlay-1);\n}\n";
    expect(await lint(shadow, "src/ui/Dialog.module.css")).toEqual([]);
    expect(await lint(shadow, f)).toContain("ghostlink/shadow-tokens");
  }, SLOW);
  it("allows raw values inside src/design/", async () => {
    expect(await lint(".a {\n  color: #fff;\n}\n", "src/design/x.css")).toEqual([]);
  }, SLOW);
});
