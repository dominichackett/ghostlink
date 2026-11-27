import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { expect, test } from "@playwright/test";
import { BLANK_DB_ENV } from "../../playwright.env";

// Production build must answer 404 for /styleguide (Req 50.10, 50.11).
// Builds the app, starts server.ts with NODE_ENV=production on its own port, and requests the page.
const PORT = Number(process.env.E2E_PROD_PORT ?? 3200);
const BASE = `http://127.0.0.1:${PORT}`;
const NPX = process.platform === "win32" ? "npx.cmd" : "npx";

test.describe("production build", () => {
  test.describe.configure({ mode: "serial" });
  test.setTimeout(600_000);

  let server: ChildProcess | undefined;

  test.beforeAll(({}, testInfo) => {
    // The server is not theme dependent, so run once.
    test.skip(testInfo.project.name !== "dash-dark", "runs once, in the dash-dark project");
  });

  test.afterAll(() => {
    if (server?.pid) {
      if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(server.pid), "/T", "/F"]);
      else server.kill("SIGTERM");
    }
  });

  test("/styleguide returns 404", async ({ request }) => {
    const build = spawnSync(NPX, ["next", "build"], {
      encoding: "utf8",
      shell: process.platform === "win32",
      env: { ...process.env, NODE_ENV: "production" },
    });
    expect(build.status, `next build failed:\n${build.stdout}\n${build.stderr}`).toBe(0);

    server = spawn(NPX, ["tsx", "server.ts"], {
      shell: process.platform === "win32",
      env: { ...process.env, ...BLANK_DB_ENV, NODE_ENV: "production", PORT: String(PORT), HOST: "127.0.0.1" },
      stdio: "ignore",
    });

    await expect
      .poll(async () => (await request.get(`${BASE}/api/health`).catch(() => null))?.status(), { timeout: 60_000 })
      .toBeDefined();

    expect((await request.get(`${BASE}/styleguide`)).status()).toBe(404);
    expect((await request.get(`${BASE}/styleguide/anything`)).status()).toBe(404);
  });
});
