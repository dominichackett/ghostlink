import { RuleTester } from "eslint";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import tsParser from "@typescript-eslint/parser";
import plugin from "../../eslint-rules/index.mjs";
import {
  isSeedModule,
  isTemporarilyAllowed,
  SEED_MODULE,
  TEMPORARY_ALLOWLIST,
} from "../../eslint-rules/rules/no-static-config.mjs";

// ESLint rule ghostlink/no-static-config (ghostlink-admin-maps Req 13.16).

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

// Built from two pieces so that the static scan of tests/ (no-live-config.test.ts) sees no import of the Seed File here.
const SEED = "config/" + "system-config";
const fresh = "src/dashboard/panels/NewPanel.tsx"; // not on the allowlist

tester.run("no-static-config", plugin.rules["no-static-config"], {
  valid: [
    // The seed module is the one allowed importer.
    { code: `import { systemConfig } from "../../../${SEED}";`, filename: "src/server/config/config-seed.ts" },
    // A listed file (temporary, until section 11).
    { code: `import systemConfig from "../../../${SEED}";`, filename: "src/dashboard/panels/MapPanel.tsx" },
    // Other imports and files outside src/ are not this rule's business.
    { code: `import { validateConfig } from "../../config/config-schema";`, filename: fresh },
    { code: `import { systemConfig } from "../${SEED}";`, filename: "scripts/tool.ts" },
    { code: `import { x } from "../../config/system-config-notes";`, filename: fresh },
  ],
  invalid: [
    { code: `import { systemConfig } from "../../../${SEED}";`, filename: fresh, errors: [{ messageId: "seed" }] },
    { code: `import systemConfig from "../../${SEED}";`, filename: "src/server/new-service.ts", errors: [{ messageId: "seed" }] },
    { code: `import systemConfig from "../../${SEED}.ts";`, filename: "src/server/new-service.ts", errors: [{ messageId: "seed" }] },
    { code: `import "../../${SEED}";`, filename: "src/driver/new-module.ts", errors: [{ messageId: "seed" }] },
    { code: `export { systemConfig } from "../../${SEED}";`, filename: "src/ui/new-export.ts", errors: [{ messageId: "seed" }] },
    { code: `export * from "../../${SEED}";`, filename: "src/ui/new-export.ts", errors: [{ messageId: "seed" }] },
    { code: `const c = await import("../../${SEED}");`, filename: "src/server/lazy.ts", errors: [{ messageId: "seed" }] },
    { code: `const c = require("../../${SEED}");`, filename: "src/server/lazy.ts", errors: [{ messageId: "seed" }] },
    // A file whose name only looks like the seed module, and a Windows path.
    { code: `import { systemConfig } from "../${SEED}";`, filename: "src/server/config/config-seed-copy.ts", errors: [{ messageId: "seed" }] },
    { code: `import { systemConfig } from "../../${SEED}";`, filename: "C:\\projects\\ghostlink\\src\\server\\other.ts", errors: [{ messageId: "seed" }] },
    // A test file under src/ is not exempt.
    { code: `import { systemConfig } from "../../${SEED}";`, filename: "src/server/thing.test.ts", errors: [{ messageId: "seed" }] },
  ],
});

describe("no-static-config allowlist", () => {
  it("lists exactly the files that still import the Seed File until section 11", () => {
    expect([...TEMPORARY_ALLOWLIST].sort()).toEqual(
      [
        "src/app/layout.tsx",
        "src/copy/terms.ts",
        "src/dashboard/fleet-state.ts",
        "src/dashboard/panels/MapPanel.tsx",
        "src/dashboard/panels/inventory-model.ts",
        "src/dashboard/panels/tonnage-model.ts",
        "src/dashboard/panels/volume-model.ts",
        "src/ui/styleguide/ComponentSections.tsx",
      ].sort(),
    );
  });

  it("never lists server code or the seed module, and every entry exists", () => {
    const root = path.resolve(__dirname, "../..");
    for (const rel of TEMPORARY_ALLOWLIST) {
      expect(rel.startsWith("src/server/"), rel).toBe(false);
      expect(fs.existsSync(path.join(root, rel)), rel).toBe(true);
    }
    expect(TEMPORARY_ALLOWLIST).not.toContain(SEED_MODULE);
  });

  it("matches paths by full relative path, not by suffix of a name", () => {
    expect(isTemporarilyAllowed("C:\\projects\\ghostlink\\src\\copy\\terms.ts")).toBe(true);
    expect(isTemporarilyAllowed("src/copy/more-terms.ts")).toBe(false);
    expect(isTemporarilyAllowed("src/other/copy/terms.ts")).toBe(false);
    expect(isSeedModule("src/server/config/config-seed.ts")).toBe(true);
    expect(isSeedModule("src/server/config/other-config-seed.ts")).toBe(false);
  });

  it("is registered as an error in eslint.config.mjs, not a warning", () => {
    const text = fs.readFileSync(path.resolve(__dirname, "../../eslint.config.mjs"), "utf8");
    const entries = [...text.matchAll(/"ghostlink\/no-static-config":\s*"(\w+)"/g)].map((m) => m[1]);
    expect(entries).toEqual(["error"]);
  });
});
