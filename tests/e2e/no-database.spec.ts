import { expect, test } from "@playwright/test";

// The e2e server must run without a database even when `.env.local` holds real MySQL settings (see playwright.env.ts).
test("the e2e server reports the database as unavailable", async ({ request }, testInfo) => {
  test.skip(testInfo.project.name !== "dash-dark", "runs once, in the dash-dark project");
  const res = await request.get("/api/health");
  const body = await res.json();
  console.log("health:", JSON.stringify(body));
  expect(body.db).toBe("unavailable");
  // Never the user's `.cache/config-snapshot.json`: the server starts from the Seed File.
  expect(body.config.source).toBe("SEED_FILE");
});
