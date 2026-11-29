import { describe, it, expect } from "vitest";
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkUiReview, parseItems } from "../../scripts/check-ui-review";
import { SCREENS } from "../../src/design/screens";

const requirements = readFileSync(".kiro/specs/radio-kiro/requirements.md", "utf8");
const checklist = readFileSync("docs/ui-review-checklist.md", "utf8");

/** Criterion ids `UI-<req>.<n>` for Requirements 42 to 49 found in requirements.md. */
function requiredIds(): string[] {
  const ids: string[] = [];
  const sections = requirements.split(/^### Requirement /m).slice(1);
  for (const section of sections) {
    const req = Number(/^(\d+):/.exec(section)?.[1]);
    if (req < 42 || req > 49) continue;
    const ac = section.split("#### Acceptance Criteria")[1] ?? "";
    for (const m of ac.matchAll(/^(\d+)\. /gm)) ids.push(`UI-${req}.${m[1]}`);
  }
  return ids;
}

describe("UI Review Checklist (Req 50.1)", () => {
  it("has an item for every criterion of Requirements 42 to 49", () => {
    const required = requiredIds();
    expect(required).toHaveLength(65);
    const have = new Set(parseItems(checklist).map((i) => i.id));
    expect(required.filter((id) => !have.has(id))).toEqual([]);
  });

  it("uses only known verification methods and starts unticked", () => {
    const rows = checklist.split("\n").filter((l) => /^\| UI-\d+\.\d+ /.test(l));
    for (const row of rows) {
      const cols = row.split("|").map((c) => c.trim());
      const methods = cols[3].split(",").map((m) => m.trim());
      for (const m of methods) expect(["lint", "axe", "visual", "layout", "manual"]).toContain(m);
      expect(cols[4]).toBe("[ ]");
    }
  });
});

describe("screen registry and review check", () => {
  it("registers the 21 screens with unique ids", () => {
    // 16 screens of the radio-kiro spec, SettingsSignIn, SettingsPassword, Settings and SettingsConfirm of
    // ghostlink-admin-maps, and PlantPicker of haul-cubic-yards (Req 11.8).
    expect(SCREENS).toHaveLength(21);
    expect(new Set(SCREENS.map((s) => s.id)).size).toBe(21);
    expect(SCREENS).toContainEqual({ id: "PlantPicker", app: "driver", module: "src/driver/ui/PlantPicker.tsx" });
  });

  it("fails for a missing or unticked record and passes for a ticked one", () => {
    const root = mkdtempSync(join(tmpdir(), "uirev-"));
    try {
      const screen = SCREENS[0];
      mkdirSync(join(root, "docs/ui-review"), { recursive: true });
      mkdirSync(join(root, screen.module, ".."), { recursive: true });
      writeFileSync(join(root, "docs/ui-review-checklist.md"), checklist);
      writeFileSync(join(root, screen.module), "export {};\n");
      expect(checkUiReview(root).join("\n")).toContain("no review record");

      const record = join(root, `docs/ui-review/${screen.id}.md`);
      writeFileSync(record, checklist);
      expect(checkUiReview(root).join("\n")).toContain("unticked");

      writeFileSync(record, checklist.replace(/\[ \]/g, "[x]"));
      expect(checkUiReview(root)).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
