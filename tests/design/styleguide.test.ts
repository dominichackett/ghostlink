import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { COMPONENT_STATES, STATE_LABELS } from "../../src/copy/styleguide";
import { CORE_COLOR_TOKENS, DASHBOARD_ONLY_COLOR_TOKENS, MAP_TOKENS } from "../../src/design/tokens";
import { isAllowedRoute } from "../../eslint-rules/checks.mjs";

const css = readFileSync("src/ui/styleguide/StyleGuide.module.css", "utf8");
const page = readFileSync("src/app/styleguide/page.tsx", "utf8");

describe("Style Guide (Req 50.10, 50.11)", () => {
  it("has a swatch rule for every colour and map token", () => {
    const all = [...CORE_COLOR_TOKENS, ...DASHBOARD_ONLY_COLOR_TOKENS, ...MAP_TOKENS];
    for (const t of all) expect(css, t).toContain(`.chip[data-token="${t}"]`);
  });

  it("labels every state of the spec", () => {
    expect(COMPONENT_STATES).toEqual(["idle", "pressed", "focus", "disabled", "loading", "empty", "error", "offline"]);
    for (const s of COMPONENT_STATES) expect(STATE_LABELS[s]).toBe(s.toUpperCase());
  });

  it("page answers 404 in production and is on the route allowlist", () => {
    expect(page).toMatch(/process\.env\.NODE_ENV === "production"\) notFound\(\)/);
    expect(isAllowedRoute("/styleguide")).toBe(true);
  });
});
