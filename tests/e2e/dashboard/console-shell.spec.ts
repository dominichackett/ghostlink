import { expect, test, type Page } from "@playwright/test";
import { panelName } from "../../../src/copy/panel-states";
import { checkAxe, expectNoScroll, themeFor } from "../helpers";
import { boxOf, openConsole } from "../helpers/dashboard";

// Dispatch console shell (task 20.12; Req 46.1, 46.2, 46.3, 46.9, 46.11, 48.5, 49.1, 49.2, 49.7, 50.9).
// The server is stubbed (see helpers/dashboard.ts), so the shell shows its ready state with empty panels.

const WIDE_MIN = 1600;
const GAP = 8;

interface PanelRect {
  panel: string;
  x: number;
  y: number;
  right: number;
  bottom: number;
  w: number;
  h: number;
}

/** Visible `[data-panel]` regions, in DOM order. */
async function visiblePanels(page: Page): Promise<PanelRect[]> {
  return page.evaluate(() =>
    Array.from(document.querySelectorAll<HTMLElement>("[data-panel]"))
      .map((el) => ({ panel: el.dataset.panel ?? "", r: el.getBoundingClientRect() }))
      .filter(({ r }) => r.width > 0 && r.height > 0)
      .map(({ panel, r }) => ({ panel, x: r.x, y: r.y, right: r.right, bottom: r.bottom, w: r.width, h: r.height })),
  );
}

const viewportWidth = (page: Page): number => page.viewportSize()?.width ?? 0;

test.describe("console shell", () => {
  test("axe: no serious or critical violations in the dark and the light theme", async ({ page }, testInfo) => {
    const external = await openConsole(page, testInfo);
    const own = themeFor(testInfo);
    await checkAxe(page);
    // Switch to the other theme through the toggle and check it too.
    await page.getByRole("button", { name: "Theme" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", own === "dash-dark" ? "dash-light" : "dash-dark");
    await checkAxe(page);
    external.assertNone();
  });

  test("wide: no page scroll, five or more panels and three column offsets at 1920x1080", async ({ page }, testInfo) => {
    test.skip(viewportWidth(page) < WIDE_MIN, "wide profile only");
    await openConsole(page, testInfo);
    await expectNoScroll(page);
    const panels = await visiblePanels(page);
    expect(panels.length, "visible [data-panel] regions").toBeGreaterThanOrEqual(5);
    expect(new Set(panels.map((p) => Math.round(p.x))).size, "distinct column offsets").toBeGreaterThanOrEqual(3);
    const vp = page.viewportSize()!;
    for (const p of panels) {
      expect(p.right, `${p.panel} right edge`).toBeLessThanOrEqual(vp.width + 0.5);
      expect(p.bottom, `${p.panel} bottom edge`).toBeLessThanOrEqual(vp.height + 0.5);
    }
  });

  test("compact: usable at 1366x768 with scrolling confined to panels", async ({ page }, testInfo) => {
    test.skip(viewportWidth(page) >= WIDE_MIN, "compact profile only");
    await openConsole(page, testInfo);
    await expectNoScroll(page);
    const panels = await visiblePanels(page);
    expect(panels.length, "visible [data-panel] regions").toBeGreaterThanOrEqual(5);
    expect(new Set(panels.map((p) => Math.round(p.x))).size, "distinct column offsets").toBeGreaterThanOrEqual(3);
    const vp = page.viewportSize()!;
    for (const p of panels) {
      expect(p.right, `${p.panel} right edge`).toBeLessThanOrEqual(vp.width + 0.5);
      expect(p.bottom, `${p.panel} bottom edge`).toBeLessThanOrEqual(vp.height + 0.5);
      expect(p.h, `${p.panel} height`).toBeGreaterThanOrEqual(100);
    }
    // Inventory and volumes are tabs in the compact profile, and the logs tab content scrolls inside its panel.
    await expect(page.getByRole("tab", { name: "VOLUMES" })).toBeVisible();
    const overflow = await page.evaluate(
      () => getComputedStyle(document.querySelector('[data-panel="logs"] [role="tabpanel"]:not([data-state="inactive"])')!).overflowY,
    );
    expect(overflow, "logs tab content scrolls inside the panel").toBe("auto");
  });

  test("each visible panel shows its whole state message inside the panel", async ({ page }, testInfo) => {
    await openConsole(page, testInfo);
    const clipped = await page.evaluate(() =>
      Array.from(document.querySelectorAll<HTMLElement>("[data-panel]")).flatMap((cell) => {
        const c = cell.getBoundingClientRect();
        if (c.width === 0 || c.height === 0) return [];
        return Array.from(cell.querySelectorAll<HTMLElement>("[data-state] > p"))
          .filter((p) => p.getBoundingClientRect().height > 0)
          // A message inside a scroll container of the panel (the logs tab content) is reached by scrolling the panel.
          .filter((p) => {
            for (let el = p.parentElement; el && el !== cell; el = el.parentElement) {
              if (/(auto|scroll)/.test(getComputedStyle(el).overflowY)) return false;
            }
            return true;
          })
          .filter((p) => p.getBoundingClientRect().bottom > c.bottom + 0.5)
          .map((p) => `${cell.dataset.panel}: "${p.textContent}" ends at ${p.getBoundingClientRect().bottom}, panel at ${c.bottom}`);
      }),
    );
    expect(clipped, "state messages cut off at the panel edge").toEqual([]);
  });

  test("stacked: one column below 800 px", async ({ page }, testInfo) => {
    await openConsole(page, testInfo, { viewport: { width: 700, height: 900 } });
    const panels = await visiblePanels(page);
    expect(panels.length, "visible [data-panel] regions").toBeGreaterThanOrEqual(5);
    expect(new Set(panels.map((p) => Math.round(p.x))).size, "one column offset").toBe(1);
    expect(new Set(panels.map((p) => Math.round(p.w))).size, "one column width").toBe(1);
    // Panels follow each other from the top, never side by side.
    const sorted = [...panels].sort((a, b) => a.y - b.y);
    for (let i = 1; i < sorted.length; i += 1) {
      expect(sorted[i].y, `${sorted[i].panel} starts below ${sorted[i - 1].panel}`).toBeGreaterThanOrEqual(sorted[i - 1].bottom - 0.5);
    }
    const sw = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(sw, "horizontal overflow").toBeLessThanOrEqual(0);
  });

  test("header is 40 px, footer is 24 px and the gaps are 8 px", async ({ page }, testInfo) => {
    await openConsole(page, testInfo);
    const header = await page.getByRole("banner").boundingBox();
    const footer = await page.getByRole("contentinfo").boundingBox();
    expect(header!.height, "header height").toBeCloseTo(40, 0);
    expect(footer!.height, "footer height").toBeCloseTo(24, 0);
    const vp = page.viewportSize()!;
    expect(footer!.y + footer!.height, "footer sits at the bottom of the viewport").toBeCloseTo(vp.height, 0);

    const near = (actual: number, name: string) => expect(Math.abs(actual - GAP), `${name} gap ${actual} px`).toBeLessThanOrEqual(0.5);
    const a = {
      alerts: await boxOf(page, '[data-panel="alerts"]'),
      fleet: await boxOf(page, '[data-panel="fleet"]'),
      tickets: await boxOf(page, '[data-panel="tickets"]'),
      map: await boxOf(page, '[data-panel="map"]'),
      logs: await boxOf(page, '[data-panel="logs"]'),
      invVol: await boxOf(page, '[data-group="inventory-volumes"]'),
    };
    for (const [k, v] of Object.entries(a)) expect(v, `${k} box`).not.toBeNull();
    // Columns: map|inventory, fleet|tickets, alerts|logs, 8 px apart.
    near(a.fleet!.x - a.map!.right, "map to fleet");
    near(a.alerts!.x - a.fleet!.right, "fleet to alerts");
    // Rows within each column.
    near(a.invVol!.y - a.map!.bottom, "map to inventory");
    near(a.tickets!.y - a.fleet!.bottom, "fleet to tickets");
    near(a.logs!.y - a.alerts!.bottom, "alerts to logs");
    // The top row starts under the header and the bottom row ends above the footer with no extra margin.
    expect(a.map!.y, "grid starts under the header").toBeCloseTo(header!.y + header!.height, 0);
    expect(a.invVol!.bottom, "grid ends above the footer").toBeCloseTo(footer!.y, 0);
    if (viewportWidth(page) >= WIDE_MIN) {
      const inv = await boxOf(page, '[data-panel="inventory"]');
      const vol = await boxOf(page, '[data-panel="volumes"]');
      near(vol!.x - inv!.right, "inventory to volumes");
    }
  });

  test("skip links move focus to the Alert Area and the fleet table", async ({ page }, testInfo) => {
    await openConsole(page, testInfo);
    // The skip links are the first stops in the tab order.
    await page.keyboard.press("Tab");
    await expect(page.getByRole("link", { name: "Skip to Alert Area" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.locator("#console-alerts")).toBeFocused();
    await expect(page.locator("#console-alerts")).toHaveAttribute("data-panel", "alerts");

    await page.getByRole("link", { name: "Skip to fleet table" }).focus();
    await expect(page.getByRole("link", { name: "Skip to fleet table" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.locator("#console-fleet")).toBeFocused();
    await expect(page.locator("#console-fleet")).toHaveAttribute("data-panel", "fleet");
  });

  test("regions are named from the panel titles and the DOM follows the reading order", async ({ page }, testInfo) => {
    await openConsole(page, testInfo);
    await expect(page.getByRole("main", { name: "Dispatch console" })).toBeVisible();
    const wide = viewportWidth(page) >= WIDE_MIN;
    const regions = [panelName("alerts"), panelName("fleet"), panelName("tickets"), panelName("map"), panelName("inventory"), panelName("logs", "FRAMES")];
    if (wide) regions.push(panelName("volumes"));
    for (const name of regions) {
      await expect(page.getByRole("region", { name, exact: true }), `region ${name}`).toBeVisible();
    }
    const order = await page.evaluate(() => {
      const banner = document.querySelector("body header");
      const panels = Array.from(document.querySelectorAll<HTMLElement>("[data-panel]"));
      const first = panels[0];
      return {
        bannerFirst: !!banner && !!first && !!(banner.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING),
        ids: panels.map((p) => p.dataset.panel),
      };
    });
    expect(order.bannerFirst, "header precedes the panels").toBe(true);
    // Compact: VOLUMES is an inactive tab and is not in the DOM.
    const expected = ["alerts", "fleet", "tickets", "map", "inventory", ...(wide ? ["volumes"] : []), "logs"];
    expect(order.ids, "panel DOM order").toEqual(expected);
  });

  test("theme toggle switches DARK and LIGHT and persists across reload", async ({ page }, testInfo) => {
    await openConsole(page, testInfo);
    const own = themeFor(testInfo);
    const toggle = page.getByRole("button", { name: "Theme" });
    const [firstText, secondText] = own === "dash-dark" ? ["DARK", "LIGHT"] : ["LIGHT", "DARK"];
    const [firstTheme, secondTheme] = own === "dash-dark" ? ["dash-dark", "dash-light"] : ["dash-light", "dash-dark"];
    await expect(toggle).toHaveText(firstText);

    await toggle.click();
    await expect(toggle).toHaveText(secondText);
    await expect(page.locator("html")).toHaveAttribute("data-theme", secondTheme);
    expect(await page.evaluate(() => localStorage.getItem("ghostlink_dash_theme"))).toBe(secondTheme);

    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", secondTheme);
    await expect(page.getByRole("button", { name: "Theme" })).toHaveText(secondText);

    await page.getByRole("button", { name: "Theme" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", firstTheme);
  });

  test("the clock shows 24-hour time with the time zone", async ({ page }, testInfo) => {
    await openConsole(page, testInfo);
    const clock = page.locator("header time");
    await expect(clock).toHaveText(/^\d{2}:\d{2}:\d{2} AST \(UTC-4\)$/);
    // Fixed system time 18:32:07 UTC is 14:32:07 in America/Port_of_Spain.
    await expect(clock).toHaveText("14:32:07 AST (UTC-4)");
  });

  test("the header shows the connection state, and an unavailable server shows OFFLINE", async ({ page }, testInfo) => {
    await openConsole(page, testInfo, { server: "unavailable" });
    await expect(page.getByText(/^OFFLINE/).first()).toBeVisible();
    // Panels name the condition in text (Req 46.9, 46.11).
    await expect(page.getByText(/LAST UPDATE --:--:--/).first()).toBeVisible();
    await checkAxe(page);
  });

  test("no request goes to a host other than the app origin", async ({ page }, testInfo) => {
    const external = await openConsole(page, testInfo);
    await page.getByRole("button", { name: "Theme" }).click();
    await page.getByRole("button", { name: "Keyboard shortcuts" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    external.assertNone();
    expect(new Set(external.hosts()), "hosts contacted").toEqual(new Set(["127.0.0.1:" + (process.env.E2E_PORT ?? "3100")]));
  });

  test("visual regression: the shell in the project theme and viewport", async ({ page }, testInfo) => {
    await openConsole(page, testInfo);
    await expect(page).toHaveScreenshot("console-shell.png");
  });
});
