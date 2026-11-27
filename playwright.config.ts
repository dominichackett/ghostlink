import { defineConfig, type Project } from "@playwright/test";
import { BLANK_DB_ENV } from "./playwright.env";

// Playwright harness (Req 50.3-50.5). Each project fixes the viewport and theme.
// The theme is read by tests through `themeFor(testInfo)` (tests/e2e/helpers).
const PORT = Number(process.env.E2E_PORT ?? 3100);
const BASE_URL = `http://127.0.0.1:${PORT}`;

type Theme = "driver-day" | "driver-night" | "dash-dark" | "dash-light";

function project(name: string, theme: Theme, width: number, height: number): Project {
  const driver = theme.startsWith("driver");
  return {
    name,
    metadata: { theme },
    // Driver specs run only on Driver projects, Dashboard specs only on Dashboard projects.
    // Shared specs (smoke, styleguide) run on all projects.
    testIgnore: driver ? "**/dashboard/**" : "**/driver/**",
    use: {
      viewport: { width, height },
      colorScheme: theme === "driver-day" || theme === "dash-light" ? "light" : "dark",
      reducedMotion: "reduce",
      hasTouch: theme.startsWith("driver"),
      isMobile: theme.startsWith("driver"),
    },
  };
}

export default defineConfig({
  testDir: "tests/e2e",
  testMatch: "**/*.spec.ts",
  // The NVDA tests in tests/e2e-sr take over the desktop. They run only through playwright.sr.config.ts (`npm run test:sr`).
  testIgnore: "**/e2e-sr/**",
  outputDir: "test-results",
  snapshotPathTemplate: "tests/e2e/__screenshots__/{projectName}/{testFilePath}/{arg}{ext}",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  expect: {
    toHaveScreenshot: { maxDiffPixelRatio: 0.002, animations: "disabled" },
  },
  use: {
    baseURL: BASE_URL,
    serviceWorkers: "block",
  },
  projects: [
    project("driver-day-portrait", "driver-day", 360, 640),
    project("driver-night-portrait", "driver-night", 360, 640),
    project("driver-day-landscape", "driver-day", 640, 360),
    project("driver-night-landscape", "driver-night", 640, 360),
    project("dash-dark", "dash-dark", 1920, 1080),
    project("dash-light", "dash-light", 1920, 1080),
    project("dash-dark-compact", "dash-dark", 1366, 768),
    project("dash-light-compact", "dash-light", 1366, 768),
  ],
  webServer: {
    command: "npx tsx server.ts",
    url: `${BASE_URL}/api/health`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    env: { ...BLANK_DB_ENV, PORT: String(PORT), HOST: "127.0.0.1" },
  },
});
