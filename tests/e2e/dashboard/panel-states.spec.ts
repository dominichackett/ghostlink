import { expect, test, type Locator, type Page } from "@playwright/test";
import { formatLocalTime } from "../../../src/copy/format";
import { logTabLabels } from "../../../src/copy/terms";
import {
  panelName, panelStateMessage, type PanelId, type PanelStateKind,
} from "../../../src/copy/panel-states";
import { checkAxe } from "../helpers";
import { FIXED_TIME, TICKET_FIXTURE, openConsole } from "../helpers/dashboard";

// Panel states gate (task 20.14; Req 46.9, 46.10, 46.11, 49.7, 50.3, 50.4, 50.8). Every panel (map, fleet, Alert Area,
// tickets, inventory, volumes and each logs tab) is forced into its empty, loading, error and offline state through the
// stubbed server of helpers/dashboard.ts. Each state must name the panel and the condition in text. Loading must be a
// placeholder with the layout of the content, not a spinner alone. Offline must show the time of the last update.
// The visual baselines of every state of every panel are taken by the specs that own the panel (fleet-map-frames,
// alerts-inventory-logs, tickets, volumes, returned-concrete).

test.describe.configure({ timeout: 180_000 });

interface Target {
  panel: PanelId;
  /** Logs tab. */
  tab?: "FRAMES" | "BILLING" | "TONNAGE" | "RETURNED" | "HYDRATION";
}

const TARGETS: readonly Target[] = [
  { panel: "map" },
  { panel: "fleet" },
  { panel: "alerts" },
  { panel: "tickets" },
  { panel: "inventory" },
  { panel: "volumes" },
  { panel: "logs", tab: "FRAMES" },
  { panel: "logs", tab: "BILLING" },
  { panel: "logs", tab: "TONNAGE" },
  { panel: "logs", tab: "RETURNED" },
  { panel: "logs", tab: "HYDRATION" },
];

const label = (t: Target): string => panelName(t.panel, t.tab);

/** What the condition looks like in the message of each state. */
const CONDITION: Record<PanelStateKind, RegExp> = {
  empty: /\bno\b/i,
  loading: /\bloading\b/i,
  error: /(could not|failed)/i,
  offline: /no connection to the server/i,
};

/** The panel of a target, made visible: the INVENTORY and VOLUMES tabs of the compact profile and the logs tabs. */
async function show(page: Page, t: Target): Promise<Locator> {
  if (t.panel === "logs") {
    const tab = page.getByRole("tab", { name: logTabLabels[t.tab!], exact: true }); // the tab id TONNAGE shows as HAULS
    await tab.click();
    await expect(tab).toHaveAttribute("aria-selected", "true");
  } else if (t.panel === "inventory" || t.panel === "volumes") {
    const outer = page.getByRole("tab", { name: t.panel.toUpperCase(), exact: true });
    if ((await outer.count()) > 0) {
      await outer.click();
      await expect(outer).toHaveAttribute("aria-selected", "true");
    }
  }
  const scope = page.locator(`[data-panel="${t.panel}"]`);
  await expect(scope, `${label(t)} panel`).toBeVisible();
  return scope;
}

/** The designed state element of a panel. Tab triggers also carry `data-state`, so the tag narrows it. The offline state has no live role. */
const stateOf = (scope: Locator, state: PanelStateKind): Locator =>
  scope.locator(`div[data-state="${state}"]`).first();

/** Panels with a real table or map take a moment to settle after the console is online. */
async function expectState(scope: Locator, t: Target, state: PanelStateKind, opts: { lastUpdateMs?: number | null } = {}) {
  const el = stateOf(scope, state);
  await expect(el, `${label(t)} is ${state}`).toBeVisible({ timeout: 30_000 });
  const message = panelStateMessage(t.panel, state, { tab: t.tab, lastUpdateMs: opts.lastUpdateMs });
  // The text names the panel and the condition, as written in design.md "Panel states".
  await expect(el.locator("p"), `${label(t)} ${state} message`).toHaveText(message);
  expect(message.startsWith(`${label(t)}: `), `${message} starts with the panel name`).toBe(true);
  expect(message, `${label(t)} ${state} names the condition`).toMatch(CONDITION[state]);
  return el;
}

/** Panels the next tab click would hide are checked one after the other. `axeTabs` also runs axe on each tab. */
async function eachTarget(page: Page, check: (scope: Locator, t: Target) => Promise<void>, axeTabs = true): Promise<void> {
  await checkAxe(page);
  for (const t of TARGETS) {
    const scope = await show(page, t);
    await check(scope, t);
    // The default tab was checked above. Every other tab, and the VOLUMES tab of the compact profile, is its own screen.
    if (axeTabs && ((t.tab && t.tab !== "FRAMES") || t.panel === "volumes")) await checkAxe(page);
  }
}

test.describe("panel states", () => {
  test("empty: every panel names itself and says it has nothing to show", async ({ page }, testInfo) => {
    const handle = await openConsole(page, testInfo, { state: "empty" });
    await eachTarget(page, async (scope, t) => {
      await expectState(scope, t, "empty");
      // An empty panel draws no skeleton: the message is the whole content.
      await expect(scope.locator('[data-part="skeleton"]')).toHaveCount(0);
    });
    handle.assertNone();
  });

  test("loading: every panel shows a placeholder with the layout of its content and a message, not a spinner alone", async ({ page }, testInfo) => {
    const handle = await openConsole(page, testInfo, { state: "loading" });
    await eachTarget(page, async (scope, t) => {
      const el = await expectState(scope, t, "loading");
      const skeleton = el.locator('[data-part="skeleton"]');
      await expect(skeleton, `${label(t)} placeholder`).toBeVisible();
      const shape = await skeleton.evaluate((s) => {
        const header = s.firstElementChild as HTMLElement;
        const rows = Array.from(s.children).slice(1) as HTMLElement[];
        return {
          headerHeight: header.getBoundingClientRect().height,
          headerBars: header.children.length,
          rowHeights: rows.map((r) => r.getBoundingClientRect().height),
          rowBars: rows.map((r) => r.children.length),
          barSizes: Array.from(s.querySelectorAll("span")).map((b) => b.getBoundingClientRect().width * b.getBoundingClientRect().height),
        };
      });
      // The same header (32 px) and row (28 px) heights as the tables the placeholder stands for.
      expect(shape.headerHeight, `${label(t)} placeholder header height`).toBeCloseTo(32, 0);
      expect(shape.rowHeights.length, `${label(t)} placeholder rows`).toBeGreaterThanOrEqual(2);
      for (const h of shape.rowHeights) expect(h, `${label(t)} placeholder row height`).toBeCloseTo(28, 0);
      expect(shape.headerBars, `${label(t)} placeholder columns`).toBeGreaterThanOrEqual(2);
      for (const n of shape.rowBars) expect(n, `${label(t)} row columns match the header`).toBe(shape.headerBars);
      for (const area of shape.barSizes) expect(area, `${label(t)} placeholder bars are drawn`).toBeGreaterThan(0);
      // The text is there beside the bars, and nothing spins.
      await expect(el.locator("p"), `${label(t)} message beside the placeholder`).toBeVisible();
      await expect(scope.locator('[role="progressbar"]')).toHaveCount(0);
      const animations = await scope.evaluate((n) => n.getAnimations({ subtree: true }).length);
      expect(animations, `${label(t)} running animations`).toBe(0);
    });
    handle.assertNone();
  });

  test("error: every panel says it could not read its data and what to do", async ({ page }, testInfo) => {
    const handle = await openConsole(page, testInfo, { state: "error" });
    await eachTarget(page, async (scope, t) => {
      const el = await expectState(scope, t, "error");
      await expect(el, `${label(t)} error is announced`).toHaveAttribute("role", "alert");
    });
    handle.assertNone();
  });

  test("offline before any update: every panel says no data has been received and shows no time", async ({ page }, testInfo) => {
    const handle = await openConsole(page, testInfo, { state: "offline" });
    await expect(page.getByText(/^OFFLINE/).first()).toBeVisible();
    await eachTarget(page, async (scope, t) => {
      await expectState(scope, t, "offline", { lastUpdateMs: null });
      await expect(scope.locator("header").first(), `${label(t)} header`).toContainText("LAST UPDATE --:--:--");
    });
    handle.assertNone();
  });

  test("offline after data: every panel keeps its data, names the condition and shows the time of its last update", async ({ page }, testInfo) => {
    const handle = await openConsole(page, testInfo, { state: "ready", ops: true, ticketData: TICKET_FIXTURE, frames: 6 });
    // The snapshot arrived while the clock was frozen one minute before FIXED_TIME.
    const lastUpdateMs = FIXED_TIME.getTime() - 60_000;
    const lastUpdate = formatLocalTime(lastUpdateMs);
    await expect(page.locator('[data-panel="fleet"] [role="row"][data-index]').first()).toBeVisible({ timeout: 30_000 });
    handle.disconnect();
    await expect(page.getByText(/^OFFLINE/).first()).toBeVisible({ timeout: 20_000 });
    await eachTarget(page, async (scope, t) => {
      const el = await expectState(scope, t, "offline", { lastUpdateMs });
      // The header replaces UPDATED by LAST UPDATE with the time of the last update the panel received (Req 46.11).
      await expect(scope.locator("header").first(), `${label(t)} header`).toContainText(`LAST UPDATE ${lastUpdate}`);
      // Panels other than the Alert Area also put the time in the message.
      if (t.panel !== "alerts") await expect(el.locator("p")).toContainText(`from ${lastUpdate}`);
    });
    // Panels with data keep it beside the offline line.
    await expect(page.locator('[data-panel="fleet"] [role="row"][data-index]').first()).toBeVisible();
    handle.assertNone();
  });
});
