import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts", "src/**/*.test.ts"],
    exclude: ["tests/e2e/**", "tests/e2e-sr/**", "node_modules/**"],
    passWithNoTests: true,
    // The suite is large (~780 tests in ~98 files) and runs in parallel workers.
    // CPU contention makes otherwise fast tests exceed the 5000 ms default, so
    // use a project-wide 20000 ms timeout instead of per-test overrides.
    testTimeout: 20000,
    // Measured on 8 CPUs: uncapped workers let the heavy files (modem noise-fer 72 s, frame-roundtrip
    // 29 s, stylelint/eslint cold starts) contend, and one run hit two timeouts. Four workers keeps
    // each heavy file near its solo time.
    maxWorkers: 4,
  },
});
