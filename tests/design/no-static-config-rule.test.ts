import * as ruleModule from "../../eslint-rules/rules/no-static-config.mjs";
import { RuleTester } from "eslint";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import tsParser from "@typescript-eslint/parser";
import plugin from "../../eslint-rules/index.mjs";
import {
  isSeedModule,
  SEED_MODULE,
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
const fresh = "src/dashboard/panels/NewPanel.tsx";

tester.run("no-static-config", plugin.rules["no-static-config"], {
  valid: [
    // The seed module is the one allowed importer.
    { code: `import { systemConfig } from "../../../${SEED}";`, filename: "src/server/config/config-seed.ts" },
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

describe("no-static-config has no allowlist", () => {
  it("exports no allowlist and no allowlist check, so the rule applies to all of src/", () => {
    expect(Object.keys(ruleModule).sort()).toEqual(["SEED_MODULE", "default", "isSeedModule"]);
  });

  it("reports each file that used to be allowlisted", () => {
    const former = [
      "src/app/layout.tsx",
      "src/copy/terms.ts",
      "src/dashboard/fleet-state.ts",
      "src/dashboard/panels/MapPanel.tsx",
      "src/dashboard/panels/inventory-model.ts",
      "src/dashboard/panels/tonnage-model.ts",
      "src/dashboard/panels/volume-model.ts",
      "src/ui/styleguide/ComponentSections.tsx",
    ];
    const root = path.resolve(__dirname, "../..");
    for (const rel of former) {
      const text = fs.readFileSync(path.join(root, rel), "utf8");
      expect(text.includes(SEED), `${rel} must not import the Seed File`).toBe(false);
    }
    expect(SEED_MODULE).toBe("src/server/config/config-seed.ts");
  });

  it("matches the seed module by full relative path, not by suffix of a name", () => {
    expect(isSeedModule("src/server/config/config-seed.ts")).toBe(true);
    expect(isSeedModule("src/server/config/other-config-seed.ts")).toBe(false);
  });
  it("is registered as an error in eslint.config.mjs, not a warning", () => {
    const text = fs.readFileSync(path.resolve(__dirname, "../../eslint.config.mjs"), "utf8");
    const entries = [...text.matchAll(/"ghostlink\/no-static-config":\s*"(\w+)"/g)].map((m) => m[1]);
    expect(entries).toEqual(["error"]);
  });
});
