import { expect, test, type Page } from "@playwright/test";
import {
  expectNoScroll, expectPlexFontsOnly, scanComputedStyles, scanTextNodes,
} from "../helpers";
import {
  RETURNED_FIXTURE, TICKET_FIXTURE, openConsole, type ConsoleHandle,
} from "../helpers/dashboard";

// Console layout gate (task 20.14; Req 42.10, 43.6, 46.1, 46.2, 46.4, 47.1, 49.7, 50.3, 50.4, 50.8). The console is
// opened with every panel populated (operations data, tickets with Pour Records, returned concrete and frames) at
// 1920x1080 and at 1366x768, the two sizes of the Dashboard projects. The checks measure the rendered page.

test.describe.configure({ timeout: 240_000 });

const SIZES = [
  { name: "1920x1080", width: 1920, height: 1080, profile: "wide" },
  { name: "1366x768", width: 1366, height: 768, profile: "compact" },
] as const;

const LOG_TABS = ["FRAMES", "BILLING", "TONNAGE", "RETURNED", "HYDRATION"] as const;
const ORIGIN = `127.0.0.1:${process.env.E2E_PORT ?? "3100"}`;
const ROW_HEIGHT_PX = 28;

/** Every panel has data: seven alert types, inventory, tickets and Pour Records, returned concrete and frames. */
async function openPopulated(page: Page, testInfo: Parameters<typeof openConsole>[1]): Promise<ConsoleHandle> {
  const handle = await openConsole(page, testInfo, {
    state: "ready", ops: true, ticketData: TICKET_FIXTURE, returnedData: RETURNED_FIXTURE, frames: 24,
  });
  await expect(page.locator('[data-panel="fleet"] [role="row"][data-index]').first()).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('[data-panel="tickets"] [role="row"][data-index]').first()).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('[data-panel="alerts"] ul[aria-label="Active alerts"] > li').first()).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('[data-panel="logs"] [role="row"][data-index]').first()).toBeVisible({ timeout: 30_000 });
  return handle;
}

/** Shows each screen of the console in turn: the logs tabs, then the VOLUMES tab where volumes is a tab. */
async function eachScreen(page: Page, visit: (name: string) => Promise<void>): Promise<void> {
  await visit("main");
  for (const name of LOG_TABS) {
    const tab = page.getByRole("tab", { name, exact: true });
    await tab.click();
    await expect(tab).toHaveAttribute("aria-selected", "true");
    // A tab shows data, not a placeholder.
    await expect(page.locator('[data-panel="logs"] [role="tabpanel"]:not([data-state="inactive"]) :is([data-state="loading"], [data-state="empty"], [data-state="error"])')).toHaveCount(0, { timeout: 20_000 });
    await visit(`logs ${name}`);
  }
  const volumes = page.getByRole("tab", { name: "VOLUMES", exact: true });
  if ((await volumes.count()) > 0) {
    await volumes.click();
    await expect(volumes).toHaveAttribute("aria-selected", "true");
    await visit("VOLUMES tab");
  }
}

for (const size of SIZES) {
  test.describe(`console at ${size.name}`, () => {
    test.beforeEach(({}, testInfo) => {
      const vp = testInfo.project.use.viewport;
      test.skip(!vp || vp.width !== size.width || vp.height !== size.height, `${size.name} projects only`);
    });

    test("every panel is populated, inside the viewport, and the page does not scroll", async ({ page }, testInfo) => {
      await openPopulated(page, testInfo);
      await expectNoScroll(page);
      const panels = await page.evaluate(() =>
        Array.from(document.querySelectorAll<HTMLElement>("[data-panel]"))
          .map((el) => ({ panel: el.dataset.panel ?? "", r: el.getBoundingClientRect() }))
          .filter(({ r }) => r.width > 0 && r.height > 0)
          .map(({ panel, r }) => ({ panel, x: r.x, y: r.y, right: r.right, bottom: r.bottom, w: r.width, h: r.height })));
      // Wide: seven regions. Compact: VOLUMES is a tab of INVENTORY, so six (Req 46.1, 46.2).
      expect(panels.map((p) => p.panel).sort()).toEqual(
        (size.profile === "wide"
          ? ["alerts", "fleet", "inventory", "logs", "map", "tickets", "volumes"]
          : ["alerts", "fleet", "inventory", "logs", "map", "tickets"]),
      );
      expect(new Set(panels.map((p) => Math.round(p.x))).size, "distinct column offsets").toBeGreaterThanOrEqual(3);
      for (const p of panels) {
        expect(p.x, `${p.panel} left`).toBeGreaterThanOrEqual(0);
        expect(p.y, `${p.panel} top`).toBeGreaterThanOrEqual(0);
        expect(p.right, `${p.panel} right`).toBeLessThanOrEqual(size.width + 0.5);
        expect(p.bottom, `${p.panel} bottom`).toBeLessThanOrEqual(size.height + 0.5);
      }
      // No two panels overlap.
      for (let i = 0; i < panels.length; i += 1) {
        for (let j = i + 1; j < panels.length; j += 1) {
          const a = panels[i]!;
          const b = panels[j]!;
          const overlap = a.x < b.right - 0.5 && b.x < a.right - 0.5 && a.y < b.bottom - 0.5 && b.y < a.bottom - 0.5;
          expect(overlap, `${a.panel} and ${b.panel} overlap`).toBe(false);
        }
      }
      // Columns of the layout tokens: map 720 or 500, logs and alerts 440 or 304 (design.md "Dispatch Dashboard layout").
      const byName = Object.fromEntries(panels.map((p) => [p.panel, p]));
      const [mapW, sideW] = size.profile === "wide" ? [720, 440] : [500, 304];
      expect(byName.map!.w, "map column width").toBeCloseTo(mapW, 0);
      expect(byName.alerts!.w, "alerts column width").toBeCloseTo(sideW, 0);
      expect(byName.logs!.w, "logs column width").toBeCloseTo(sideW, 0);
      // Scrolling is confined to the panels: every one of them keeps its own size.
      const outer = await page.evaluate(() => ({ x: document.documentElement.scrollLeft, y: document.documentElement.scrollTop }));
      expect(outer).toEqual({ x: 0, y: 0 });
    });

    test("IBM Plex Sans and Mono are the only platform fonts on every screen", async ({ page }, testInfo) => {
      await openPopulated(page, testInfo);
      await eachScreen(page, async () => { await expectPlexFontsOnly(page); });
    });

    test("no backdrop-filter and no emoji on any screen, with the shortcut help open too", async ({ page }, testInfo) => {
      await openPopulated(page, testInfo);
      const emojiIn = async (): Promise<string[]> =>
        page.evaluate(() => {
          const re = /\p{Extended_Pictographic}/u;
          const out: string[] = [];
          document.querySelectorAll("*").forEach((el) => {
            for (const a of ["aria-label", "title", "placeholder", "alt"]) {
              const v = el.getAttribute(a);
              if (v && re.test(v.replace(/[\u00A9\u00AE\u2122](?!\uFE0F)/gu, ""))) out.push(`${el.tagName.toLowerCase()}[${a}]: ${v}`);
            }
          });
          return out;
        });
      const check = async (name: string) => {
        expect(await scanComputedStyles(page), `${name}: elements with backdrop-filter`).toEqual([]);
        const scan = await scanTextNodes(page);
        expect(scan.emoji, `${name}: emoji in text`).toEqual([]);
        expect(await emojiIn(), `${name}: emoji in labels and titles`).toEqual([]);
      };
      await eachScreen(page, check);
      await page.getByRole("button", { name: "Keyboard shortcuts" }).click();
      await expect(page.getByRole("dialog")).toBeVisible();
      await check("shortcut help");
    });

    test("numbers are right-aligned and every table row is 28 px on every screen", async ({ page }, testInfo) => {
      await openPopulated(page, testInfo);
      const seen = { numberCells: 0, rows: 0 };
      await eachScreen(page, async (name) => {
        const m = await page.evaluate((rowPx) => {
          const wrong: string[] = [];
          let numberCells = 0;
          const right = (el: Element): boolean => {
            const cs = getComputedStyle(el);
            return cs.textAlign === "right" || cs.textAlign === "end" || cs.justifyContent === "flex-end" || cs.justifyContent === "end";
          };
          document.querySelectorAll('[role="columnheader"][data-kind="number"], [role="gridcell"][data-kind="number"]').forEach((el) => {
            const r = el.getBoundingClientRect();
            if (r.width === 0 || r.height === 0) return;
            numberCells += 1;
            if (!right(el)) wrong.push(`${el.getAttribute("role")} "${(el.textContent ?? "").trim().slice(0, 20)}" is ${getComputedStyle(el).textAlign}`);
          });
          const rows: string[] = [];
          let count = 0;
          document.querySelectorAll('[role="row"][data-index]').forEach((el) => {
            const r = el.getBoundingClientRect();
            if (r.width === 0 || r.height === 0) return;
            count += 1;
            if (Math.abs(r.height - rowPx) > 0.5) rows.push(`row ${el.getAttribute("data-index")} of "${el.closest('[role="grid"]')?.getAttribute("aria-label")}": ${r.height} px`);
          });
          return { wrong, numberCells, rows, count };
        }, ROW_HEIGHT_PX);
        expect(m.wrong, `${name}: number cells not right-aligned`).toEqual([]);
        expect(m.rows, `${name}: rows not 28 px`).toEqual([]);
        seen.numberCells += m.numberCells;
        seen.rows += m.count;
      });
      expect(seen.numberCells, "number cells checked").toBeGreaterThan(20);
      expect(seen.rows, "rows checked").toBeGreaterThan(30);
    });

    test("no request leaves the origin while every screen is shown", async ({ page }, testInfo) => {
      const handle = await openPopulated(page, testInfo);
      await eachScreen(page, async () => { /* each tab is visited */ });
      await page.getByRole("button", { name: "Theme" }).click();
      await page.getByRole("button", { name: "Keyboard shortcuts" }).click();
      await expect(page.getByRole("dialog")).toBeVisible();
      handle.assertNone();
      expect(new Set(handle.hosts()), "hosts contacted").toEqual(new Set([ORIGIN]));
      const foreign = handle.urls().filter((u) => !/^(data|blob|about):/.test(u) && new URL(u).host !== ORIGIN);
      expect(foreign, "requests to another host").toEqual([]);
    });
  });
}
