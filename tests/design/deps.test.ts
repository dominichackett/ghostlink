import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Requirements 41.4, 41.5, 41.6: no stock UI kit and no utility-class framework.
const pkg = JSON.parse(readFileSync("package.json", "utf8")) as {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
};
const names = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });

const BANNED_UI_KITS: RegExp[] = [
  /^@mui\//,
  /^bootstrap$/,
  /^react-bootstrap$/,
  /^@chakra-ui\//,
  /^antd$/,
  /^@shadcn\//,
];
const BANNED_UTILITY_FRAMEWORKS: RegExp[] = [
  /^tailwindcss$/,
  /^@tailwindcss\//,
  /^tailwind-merge$/,
  /^windicss$/,
  /^unocss$/,
  /^@unocss\//,
  /^twin\.macro$/,
];

describe("UI dependency policy", () => {
  it("lists no stock UI kit", () => {
    const found = names.filter((n) => BANNED_UI_KITS.some((re) => re.test(n)));
    expect(found).toEqual([]);
  });

  it("installs no utility-class framework", () => {
    const found = names.filter((n) => BANNED_UTILITY_FRAMEWORKS.some((re) => re.test(n)));
    expect(found).toEqual([]);
  });
});
