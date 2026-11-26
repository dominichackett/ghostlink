import { nvdaTest as test } from "@guidepup/playwright";
import { expect } from "@playwright/test";
import { openConsole } from "../e2e/helpers/dashboard";

// NVDA smoke test (task 21, step 1; UI-49.1). Proves that Guidepup starts NVDA and captures speech on the Dashboard.
// Not part of `npm test` or `npm run verify`: run it with `npm run test:sr`. It takes over the desktop and speaks aloud.
// The Dashboard is served by server.ts with `/ws` and `/api/fleet` stubbed by `openConsole`, so no MySQL is needed.

test.use({ nvdaStartOptions: { capture: true } });

const MAX_TABS = 16;

test("NVDA speaks the LISTEN button and the theme toggle when tabbing through the header", async ({ page, nvda }, testInfo) => {
  await openConsole(page, testInfo, { state: "ready" });
  await expect(page.getByRole("banner").getByRole("button", { name: "LISTEN", exact: true })).toBeVisible();

  try {
    await nvda.navigateToWebContent();
    let tabs = 0;
    const heard = async () => (await nvda.spokenPhraseLog()).join("\n");
    while (tabs < MAX_TABS && !(/LISTEN/.test(await heard()) && /Theme: DARK/.test(await heard()))) {
      await nvda.press("Tab");
      tabs += 1;
    }

    const log = await nvda.spokenPhraseLog();
    console.log(`NVDA spoken phrase log after ${tabs} Tab presses:\n${JSON.stringify(log, null, 2)}`);

    expect(log.length, "NVDA spoke at least one phrase").toBeGreaterThan(0);
    expect(log.join("\n")).toMatch(/LISTEN/);
    expect(log.join("\n")).toMatch(/Theme: DARK/);
    expect(log.join("\n")).toMatch(/button/i);
  } finally {
    // Stop NVDA even when an assertion failed, so it never keeps running after the test.
    await nvda.stop();
  }
});
