import { defineConfig } from "@playwright/test";
import { withGuidepup } from "@guidepup/playwright";
import { BLANK_DB_ENV } from "./playwright.env";

// Screen-reader pass with NVDA through Guidepup (UI-49.1). These tests take over the Windows desktop and speak aloud,
// so they have their own config and script (`npm run test:sr`). `npm test`, `npm run verify` and the main
// `playwright.config.ts` (testDir `tests/e2e`) never pick them up. `withGuidepup` forces one worker and headed browsers.
const PORT = Number(process.env.E2E_PORT ?? 3100);
const BASE_URL = `http://127.0.0.1:${PORT}`;

export default withGuidepup(
  defineConfig({
    testDir: "tests/e2e-sr",
    testMatch: "**/*.spec.ts",
    outputDir: "test-results-sr",
    fullyParallel: false,
    workers: 1,
    retries: 0,
    forbidOnly: !!process.env.CI,
    reportSlowTests: null,
    timeout: 5 * 60 * 1000,
    reporter: "list",
    use: {
      baseURL: BASE_URL,
      serviceWorkers: "block",
      headless: false,
    },
    projects: [
      {
        name: "nvda-dash-dark",
        metadata: { theme: "dash-dark" },
        use: { viewport: { width: 1920, height: 1080 }, colorScheme: "dark", reducedMotion: "reduce" },
      },
    ],
    webServer: {
      command: "npx tsx server.ts",
      url: `${BASE_URL}/api/health`,
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
      env: { ...BLANK_DB_ENV, PORT: String(PORT), HOST: "127.0.0.1" },
    },
  }),
);
