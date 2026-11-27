import tsParser from "@typescript-eslint/parser";
import ghostlink from "./eslint-rules/index.mjs";

// UI quality gates (Req 41.3, 42.1-42.11, 50.6, 50.7). Rules are local, see eslint-rules/.
export default [
  {
    ignores: ["node_modules/**", ".next/**", "drizzle/**", "tests/**", "eslint-rules/**", "**/*.d.ts", "tsconfig.tsbuildinfo"],
  },
  {
    files: ["src/**/*.{ts,tsx}", "config/**/*.ts", "server.ts"],
    languageOptions: {
      parser: tsParser,
      ecmaVersion: 2022,
      sourceType: "module",
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    plugins: { ghostlink },
    rules: {
      "ghostlink/no-raw-visuals": "error",
      "ghostlink/no-emoji": "error",
      "ghostlink/no-placeholder-copy": "error",
      "ghostlink/icon-registry-only": "error",
      "ghostlink/no-shadcn-imports": "error",
      // Seed File imports (ghostlink-admin-maps Req 13.16). The rule has a temporary allowlist that section 11 removes.
      "ghostlink/no-static-config": "error",
    },
  },
];
