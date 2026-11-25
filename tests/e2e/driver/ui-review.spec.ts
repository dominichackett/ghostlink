import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import {
  expectMotionBudget,
  listHoverRules,
  measureLabels,
  scanColorUse,
} from "../helpers/a11y";
import {
  DRIVER_SCREEN_IDS,
  expectNoOverlaps,
  openDriverScreen,
  publicConfigFixture,
  waitForScreen,
} from "../helpers/driver";
import { expectNoScroll } from "../helpers";
import { CUSTOM_ICONS } from "../../../src/ui/icons/registry";
import { ICON_STROKE_WIDTH } from "../../../src/ui/icons/registry";
import { lime, neutral, themes, type ThemeName } from "../../../src/design/tokens";
import {
  audioFaultMessage,
  backgroundNoticeMessage,
  backendUnreachable,
  callSignSelectHint,
  directionsUnavailableMessage,
  driverLoadingMessage,
  gpsNoFix,
  noCallSignsMessage,
  vhfReceiptOffMessage,
  vhfReceiptOffShortMessage,
  wakeLockWarningMessage,
} from "../../../src/copy/terms";

// Driver App UI review checks (task 18.1 step 6b; Req 43.4, 43.5, 44.1, 44.2, 45.3-45.5, 45.7, 45.10-45.14, 48.2, 48.3, 48.6).
// Runs in the four driver projects. The server is stubbed as in main.spec.ts. Nothing is excluded: a failing node is a
// defect in the component.

const cfg = publicConfigFixture() as {
  callSigns: Record<string, { kind: "DUMP" | "READY_MIX" | null }>;
  ui: { statusLabels: Record<string, string>; sunriseLocal: string; sunsetLocal: string; themeHoldSec: number };
};

const THEME_KEY = "ghostlink_theme_mode";
const VIBRATION_KEY = "ghostlink_vibration";
/** Local time (America/Port_of_Spain, UTC-4) on the test day. */
const local = (hhmm: string) => new Date(`2025-03-12T${hhmm}:00-04:00`);
const minus = (hhmm: string, minutes: number) => {
  const [h, m] = hhmm.split(":").map(Number);
  const t = h * 60 + m - minutes;
  return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
};

const themeOf = (page: Page) => page.locator("html").getAttribute("data-theme");
const stored = (page: Page, key: string) => page.evaluate((k) => localStorage.getItem(k), key);
const toggle = (page: Page) => page.getByRole("button", { name: /^Theme: (DAY|NIGHT)$/ });
const bgOf = (page: Page, selector: string) => page.evaluate((s) => getComputedStyle(document.querySelector(s)!).backgroundColor, selector);
const rgb = (hex: string) => {
  const n = parseInt(hex.slice(1), 16);
  return `rgb(${n >> 16}, ${(n >> 8) & 255}, ${n & 255})`;
};

/** A clean page in the same context: init scripts and routes are per page, so each case starts from nothing. */
const fresh = (page: Page) => page.context().newPage();

async function openMenu(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Menu", exact: true }).tap();
  await waitForScreen(page, "MenuSheet");
  await expect(page.getByRole("dialog")).toBeVisible();
}

test.describe("driver app UI review", () => {
  test.setTimeout(120_000);

  // -------------------------------------------------------------------------------------------------------------
  // UI-45.3, UI-45.4, UI-45.5: Day and Night Mode, automatic switching, toggle and persistence.

  test("theme: header toggle and menu AUTO, DAY and NIGHT switch at once and persist across reload", async ({ page }, testInfo) => {
    await openDriverScreen(page, testInfo, "Main", { themeMode: "auto", time: local("14:32") });
    expect(await themeOf(page), "auto at 14:32 is Day").toBe("driver-day");
    expect(await stored(page, THEME_KEY), "auto stores nothing until chosen").toBeNull();
    const dayBg = await bgOf(page, '[data-screen="Main"]');
    expect(dayBg).toBe(rgb(themes["driver-day"].color.bg));

    await toggle(page).tap();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "driver-night", { timeout: 500 });
    expect(await stored(page, THEME_KEY)).toBe("night");
    expect(await bgOf(page, '[data-screen="Main"]'), "Night surface is applied at once").toBe(rgb(themes["driver-night"].color.bg));

    await page.reload();
    await waitForScreen(page, "Main");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "driver-night");
    expect(await stored(page, THEME_KEY), "choice persists across reload").toBe("night");

    await toggle(page).tap();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "driver-day", { timeout: 500 });
    expect(await stored(page, THEME_KEY)).toBe("day");
    await page.reload();
    await waitForScreen(page, "Main");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "driver-day");

    // Menu: NIGHT, DAY, AUTO.
    await openMenu(page);
    const radio = (name: string) => page.getByRole("radio", { name, exact: true });
    await radio("NIGHT").tap();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "driver-night", { timeout: 500 });
    expect(await stored(page, THEME_KEY)).toBe("night");
    await expect(radio("NIGHT")).toHaveAttribute("aria-checked", "true");
    await radio("DAY").tap();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "driver-day", { timeout: 500 });
    expect(await stored(page, THEME_KEY)).toBe("day");
    await radio("NIGHT").tap();
    await radio("AUTO").tap();
    expect(await stored(page, THEME_KEY)).toBe("auto");
    await expect(radio("AUTO")).toHaveAttribute("aria-checked", "true");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "driver-day", { timeout: 500 }); // 14:32 is day
    await page.reload();
    await waitForScreen(page, "Main");
    expect(await stored(page, THEME_KEY), "AUTO persists across reload").toBe("auto");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "driver-day");
  });

  test("theme: AUTO follows local time with sunrise and sunset from System Configuration", async ({ page }, testInfo) => {
    const { sunriseLocal: rise, sunsetLocal: set } = cfg.ui;
    const cases: [string, string, "driver-day" | "driver-night"][] = [
      ["a minute before sunrise", minus(rise, 1), "driver-night"],
      ["sunrise", rise, "driver-day"],
      ["a minute before sunset", minus(set, 1), "driver-day"],
      ["sunset", set, "driver-night"],
      ["14:32", "14:32", "driver-day"],
      ["23:00", "23:00", "driver-night"],
    ];
    // Main, with the live switch: the same page changes theme when the time passes sunset and the page is visible again.
    for (const [what, hhmm, expected] of cases) {
      const p = await fresh(page);
      await openDriverScreen(p, testInfo, "Main", { themeMode: "auto", time: local(hhmm) });
      await expect(p.locator("html"), `${what} (${hhmm})`).toHaveAttribute("data-theme", expected);
      await p.close();
    }
    await openDriverScreen(page, testInfo, "Main", { themeMode: "auto", time: local(minus(set, 1)) });
    await expect(page.locator("html")).toHaveAttribute("data-theme", "driver-day");
    await page.clock.setFixedTime(local(set));
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await expect(page.locator("html"), "switches when the time passes sunset").toHaveAttribute("data-theme", "driver-night");
  });

  test("theme: AUTO uses the ambient light sensor where present, with the hold time", async ({ page }, testInfo) => {
    // Running clock: the hold time needs time to pass. 14:32 is Day by the time rule.
    await openDriverScreen(page, testInfo, "Main", { themeMode: "auto", time: local("14:32"), clock: "running", lightSensor: true });
    await expect(page.locator("html")).toHaveAttribute("data-theme", "driver-day");
    await page.evaluate(() => ((window as unknown as { __lux: number }).__lux = 2));
    await page.waitForTimeout(2500);
    await expect(page.locator("html"), "a dark reading does not switch before the hold time").toHaveAttribute("data-theme", "driver-day");
    await expect(page.locator("html"), "dark reading wins over the time rule after the hold").toHaveAttribute("data-theme", "driver-night", {
      timeout: (cfg.ui.themeHoldSec + 6) * 1000,
    });
    await page.evaluate(() => ((window as unknown as { __lux: number }).__lux = 500));
    await expect(page.locator("html"), "bright reading switches back").toHaveAttribute("data-theme", "driver-day", {
      timeout: (cfg.ui.themeHoldSec + 6) * 1000,
    });
    // Between the thresholds the previous theme holds.
    await page.evaluate(() => ((window as unknown as { __lux: number }).__lux = 30));
    await page.waitForTimeout(2500);
    await expect(page.locator("html")).toHaveAttribute("data-theme", "driver-day");
  });

  for (const screen of ["CallSignSelect", "AudioFault"] as const) {
    // These screens have no toggle. The theme is document level, so the stored mode and the clock apply here too.
    test(`theme: ${screen} shows Day and Night, and follows AUTO by time`, async ({ page }, testInfo) => {
      for (const mode of ["day", "night"] as const) {
        const p = await fresh(page);
        await openDriverScreen(p, testInfo, screen, { themeMode: mode });
        const name: ThemeName = mode === "day" ? "driver-day" : "driver-night";
        await expect(p.locator("html")).toHaveAttribute("data-theme", name);
        expect(await bgOf(p, `[data-screen="${screen}"]`), `${screen} ${mode} surface`).toBe(rgb(themes[name].color.bg));
        await p.close();
      }
      for (const [hhmm, expected] of [["14:32", "driver-day"], ["23:00", "driver-night"]] as const) {
        const p = await fresh(page);
        await openDriverScreen(p, testInfo, screen, { themeMode: "auto", time: local(hhmm) });
        await expect(p.locator("html"), `auto at ${hhmm}`).toHaveAttribute("data-theme", expected);
        await p.close();
      }
    });
  }

  // -------------------------------------------------------------------------------------------------------------
  // UI-45.7: tap only, nothing depends on hover.

  test("tap: CallSignSelect, Main, MenuSheet and AudioFault work by tap alone", async ({ page }, testInfo) => {
    expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches || "ontouchstart" in window), "touch device emulation").toBe(true);
    await openDriverScreen(page, testInfo, "CallSignSelect");
    await page.getByRole("button", { name: /DUMP-01/ }).tap();
    await waitForScreen(page, "Main");

    const buttons = page.locator('[data-part="status-buttons"] button');
    await buttons.nth(1).tap(); // EN ROUTE
    await expect(page.locator('div[data-mode="confirmed"]')).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('div[data-mode="idle"]')).toBeVisible({ timeout: 15_000 });

    await page.locator('div[data-mode="idle"] button').tap(); // route selector
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.getByRole("button", { name: "DONE", exact: true }).tap();
    await expect(page.getByRole("dialog")).toHaveCount(0);

    await page.getByRole("button", { name: "PAUSE", exact: true }).tap();
    await expect(page.locator('[data-part="beaconing"]')).toContainText("PAUSED");
    await page.getByRole("button", { name: "RESUME", exact: true }).tap();
    await expect(page.locator('[data-part="beaconing"]')).toContainText("ACTIVE");

    const before = await themeOf(page);
    await toggle(page).tap();
    expect(await themeOf(page)).not.toBe(before);

    await openMenu(page);
    await page.getByRole("radio", { name: "AUTO", exact: true }).tap();
    await expect(page.getByRole("radio", { name: "AUTO", exact: true })).toHaveAttribute("aria-checked", "true");
    const vib = page.getByRole("switch", { name: /vibration/i });
    const was = await vib.getAttribute("aria-checked");
    await vib.tap();
    await expect(vib).not.toHaveAttribute("aria-checked", was!);
    await page.getByRole("button", { name: "CHANGE DRIVER", exact: true }).tap();
    await waitForScreen(page, "CallSignSelect");

    const faulty = await fresh(page);
    await openDriverScreen(faulty, testInfo, "AudioFault");
    await Promise.all([faulty.waitForEvent("load"), faulty.getByRole("button", { name: "RELOAD", exact: true }).tap()]);
    await waitForScreen(faulty, "AudioFault");
  });

  for (const screen of DRIVER_SCREEN_IDS) {
    test(`hover: ${screen} has no :hover rule that changes visibility, layout or content`, async ({ page }, testInfo) => {
      await openDriverScreen(page, testInfo, screen);
      const rules = await listHoverRules(page);
      const allowed = /^(background(-[a-z]+)*|color|[a-z-]*-color|fill|stroke)$/;
      for (const r of rules) {
        const bad = r.props.filter((p) => !allowed.test(p));
        expect(bad, `:hover rule "${r.selector}" sets properties other than colour`).toEqual([]);
      }
      testInfo.annotations.push({ type: "hover", description: `${screen}: ${rules.length} :hover rule(s), colour only` });
    });
  }

  test("hover: no Driver App style sheet has a :hover rule or a content declaration", async () => {
    const dir = resolve(process.cwd(), "src/driver/ui");
    const files = readdirSync(dir).filter((f) => f.endsWith(".css"));
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) {
      const css = readFileSync(resolve(dir, f), "utf8");
      expect(css, `${f} has :hover`).not.toMatch(/:hover/);
      expect(css, `${f} sets content`).not.toMatch(/(?<![\w-])content\s*:/);
    }
  });

  // -------------------------------------------------------------------------------------------------------------
  // UI-45.10: pressed state within 100 ms of pointerdown.

  test("pressed: a status button shows its pressed state within 100 ms of pointerdown", async ({ page }, testInfo) => {
    await openDriverScreen(page, testInfo, "Main", { callSign: "DUMP-01", ticket: false, mic: "granted", gps: true, wakeLock: "granted" });
    const button = page.locator('[data-part="status-buttons"] button').first();
    const box = (await button.boundingBox())!;
    const idleBg = await button.evaluate((b) => getComputedStyle(b).backgroundColor);
    await page.evaluate(() => {
      const w = window as unknown as { __press: { down?: number; pressed?: number } };
      w.__press = {};
      const b = document.querySelector('[data-part="status-buttons"] button')!;
      new MutationObserver(() => {
        if (b.getAttribute("data-state") === "pressed" && w.__press.pressed === undefined) w.__press.pressed = performance.now();
      }).observe(b, { attributes: true, attributeFilter: ["data-state"] });
      document.addEventListener("pointerdown", () => (w.__press.down = performance.now()), { capture: true, once: true });
    });
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await expect(button).toHaveAttribute("data-state", "pressed");
    const t = await page.evaluate(() => (window as unknown as { __press: { down: number; pressed: number } }).__press);
    expect(t.down, "pointerdown recorded").toBeGreaterThan(0);
    const delta = t.pressed - t.down;
    testInfo.annotations.push({ type: "pressed", description: `pointerdown to data-state=pressed: ${delta.toFixed(1)} ms` });
    console.log(`PRESSED ${testInfo.project.name} ${delta.toFixed(1)} ms`);
    expect(delta, "pressed state delay").toBeLessThan(100);
    // The pressed state is visible: a different surface than idle, reached with no transition delay.
    const pressed = await button.evaluate((b) => {
      const cs = getComputedStyle(b);
      return { bg: cs.backgroundColor, ms: parseFloat(cs.transitionDuration) * (cs.transitionDuration.endsWith("ms") ? 1 : 1000) };
    });
    expect(pressed.bg, "pressed surface differs from idle").not.toBe(idleBg);
    expect(pressed.ms, "pressed transition duration").toBeLessThanOrEqual(100);
    await page.mouse.move(2, 2); // slide off: cancels the tap, so nothing is sent
    await page.mouse.up();
    await expect(button).toHaveAttribute("data-state", "idle");
  });

  // -------------------------------------------------------------------------------------------------------------
  // UI-45.11, UI-45.12: confirmation line and vibration.

  test("confirmation: names the status and the transport, lasts 5 s, vibrates once for 50 ms", async ({ page }, testInfo) => {
    await openDriverScreen(page, testInfo, "Main", { callSign: "DUMP-01", ticket: false, mic: "granted", gps: true, wakeLock: "granted" });
    const label = cfg.ui.statusLabels.EN_ROUTE.toUpperCase();
    await page.locator('[data-part="status-buttons"] button').nth(1).tap();
    const confirmed = page.locator('div[data-mode="confirmed"]');
    await expect(confirmed).toBeVisible({ timeout: 15_000 });
    const t0 = Date.now();
    const text = (await confirmed.textContent()) ?? "";
    expect(text).toMatch(new RegExp(`SENT: ${label} / (INTERNET|VHF)`));
    const transport = /\/ (INTERNET|VHF)/.exec(text)![1];
    await expect(page.locator('[role="group"][aria-label="Link status"] [data-tone]').first(), "Transport Indicator agrees").toContainText(transport);
    expect(await page.evaluate(() => (window as unknown as { __vibrations: unknown[] }).__vibrations), "one 50 ms pulse").toEqual([50]);
    await expect(page.locator('div[data-mode="idle"]')).toBeVisible({ timeout: 10_000 });
    const lasted = Date.now() - t0;
    testInfo.annotations.push({ type: "confirmation", description: `${text.slice(0, 30)} lasted about ${lasted} ms` });
    expect(lasted, "confirmation lasts 5 s").toBeGreaterThan(4300);
    expect(lasted, "confirmation lasts 5 s").toBeLessThan(6000);
    expect(await page.evaluate(() => (window as unknown as { __vibrations: unknown[] }).__vibrations), "no further pulse").toEqual([50]);
  });

  test("vibration: the menu switch turns it off and the setting persists", async ({ page }, testInfo) => {
    await openDriverScreen(page, testInfo, "Main", { callSign: "DUMP-01", ticket: false, mic: "granted", gps: true, wakeLock: "granted" });
    await openMenu(page);
    const vib = page.getByRole("switch", { name: /vibration/i });
    await expect(vib, "vibration is on by default (ui.driverVibrationDefault)").toHaveAttribute("aria-checked", "true");
    await vib.tap();
    await expect(vib).toHaveAttribute("aria-checked", "false");
    expect(await stored(page, VIBRATION_KEY)).toBe("off");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.locator('[data-part="status-buttons"] button').nth(1).tap(); // LOADED needs an entry screen (task 18.2)
    await expect(page.locator('div[data-mode="confirmed"]')).toBeVisible({ timeout: 15_000 });
    expect(await page.evaluate(() => (window as unknown as { __vibrations: unknown[] }).__vibrations), "no pulse while off").toEqual([]);
    await page.reload();
    await waitForScreen(page, "Main");
    await openMenu(page);
    await expect(page.getByRole("switch", { name: /vibration/i }), "setting persists across reload").toHaveAttribute("aria-checked", "false");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.locator('[data-part="status-buttons"] button').nth(1).tap();
    await expect(page.locator('div[data-mode="confirmed"]')).toBeVisible({ timeout: 15_000 });
    expect(await page.evaluate(() => (window as unknown as { __vibrations: unknown[] }).__vibrations), "no pulse after reload").toEqual([]);
  });

  // -------------------------------------------------------------------------------------------------------------
  // UI-45.13, UI-44.1, UI-44.2, UI-45.14, UI-48.2, UI-48.6 on all four screens.

  for (const screen of DRIVER_SCREEN_IDS) {
    test.describe(screen, () => {
      test("motion: every transition and animation is 200 ms or less and nothing loops", async ({ page }, testInfo) => {
        await openDriverScreen(page, testInfo, screen);
        const { longestMs } = await expectMotionBudget(page, 200);
        testInfo.annotations.push({ type: "motion", description: `${screen}: longest transition or animation ${longestMs} ms` });
        // The Menu dialog and the route dialog open with a state change: run it with motion allowed too.
        if (screen === "Main") {
          await page.locator('div[data-mode="idle"] button').tap();
          await expect(page.getByRole("dialog")).toBeVisible();
          await expectMotionBudget(page, 200);
        }
      });

      test("palette: greys, one accent, status colours only on status elements", async ({ page }, testInfo) => {
        await openDriverScreen(page, testInfo, screen);
        const theme = (await themeOf(page)) as ThemeName;
        const c = themes[theme].color;
        const upper = (s: string) => s.toUpperCase();
        const greys = new Set(Object.values(neutral).map(upper));
        const accent = new Set([upper(c.accent), upper(c["on-accent"])]);
        // One brand accent hue: the theme accent belongs to the Signal Lime scale.
        expect(Object.values(lime).map(upper), "accent is Signal Lime").toContain(upper(c.accent));
        const statusTokens = [
          "status-loaded", "status-en-route", "status-dumped", "status-returning", "status-arrived", "status-pour-started",
          "status-pour-complete", "status-returned", "severity-info", "severity-warning", "severity-critical",
          "delivery-pending", "delivery-delivered", "delivery-undelivered", "no-contact",
        ] as const;
        const statusHex = new Set(statusTokens.map((k) => upper((c as Record<string, string>)[k])));
        // A status colour that is also a grey (NO CONTACT) is a grey by value, so it is not a status colour here.
        const statusOnly = new Set([...statusHex].filter((h) => !greys.has(h) && !accent.has(h)));

        const uses = await scanColorUse(page, "body");
        expect(uses.length, "colours measured").toBeGreaterThan(10);
        const foreign = uses.filter((u) => !greys.has(u.hex) && !accent.has(u.hex) && !statusOnly.has(u.hex));
        expect(foreign.map((u) => `${u.prop} ${u.hex} a=${u.alpha} on ${u.el}`), "colours outside the grey scale, accent and status colours").toEqual([]);
        const translucent = uses.filter((u) => u.alpha < 1);
        expect(translucent.map((u) => `${u.prop} ${u.hex} a=${u.alpha} on ${u.el}`), "translucent colours").toEqual([]);
        const misplaced = uses.filter((u) => statusOnly.has(u.hex) && u.ctx === null);
        expect(misplaced.map((u) => `${u.prop} ${u.hex} on ${u.el}`), "status colours outside a status element").toEqual([]);
        const kinds = new Set(uses.filter((u) => statusOnly.has(u.hex)).map((u) => u.ctx));
        testInfo.annotations.push({ type: "palette", description: `${screen} ${theme}: ${uses.length} colour uses; status contexts: ${[...kinds].join(", ") || "none"}` });
      });

      test("icons: custom icons from the registry at the shared stroke weight", async ({ page }, testInfo) => {
        await openDriverScreen(page, testInfo, screen);
        const svgs = await page.evaluate(() =>
          Array.from(document.querySelectorAll("svg"))
            .filter((s) => s.getClientRects().length > 0 && !s.closest("nextjs-portal"))
            .map((s) => ({
              stroke: s.getAttribute("stroke-width"),
              linecap: s.getAttribute("stroke-linecap"),
              viewBox: s.getAttribute("viewBox"),
              d: Array.from(s.querySelectorAll("path")).map((p) => p.getAttribute("d") ?? ""),
              custom: !s.classList.contains("lucide") && s.getAttribute("viewBox") === "0 0 24 24" && !s.getAttribute("class")?.includes("lucide"),
              cls: s.getAttribute("class") ?? "",
            })),
        );
        expect(svgs.length, "icons on screen").toBeGreaterThan(0);
        for (const s of svgs) expect(s.stroke, `stroke weight of an icon (${s.cls})`).toBe(String(ICON_STROKE_WIDTH));
        const customByPaths = new Map(Object.entries(CUSTOM_ICONS).map(([id, d]) => [JSON.stringify(d), id]));
        const shown = svgs.map((s) => customByPaths.get(JSON.stringify(s.d))).filter((id): id is string => !!id);
        const trucks = ["dump-truck", "mixer-truck", "quarry", "hopper", "silo"];
        const shownVehicleIcons = shown.filter((id) => trucks.includes(id));
        if (screen === "CallSignSelect") {
          const kinds = Object.values(cfg.callSigns).map((c) => c.kind);
          expect(shownVehicleIcons.filter((i) => i === "dump-truck").length, "dump truck icons").toBe(kinds.filter((k) => k === "DUMP").length);
          expect(shownVehicleIcons.filter((i) => i === "mixer-truck").length, "ready-mix truck icons").toBe(kinds.filter((k) => k === "READY_MIX").length);
        } else {
          expect(shownVehicleIcons, "no truck, quarry, hopper or silo icon on this screen").toEqual([]);
        }
        testInfo.annotations.push({ type: "icons", description: `${screen}: ${svgs.length} icons at stroke ${ICON_STROKE_WIDTH}; vehicle/site icons: ${shownVehicleIcons.join(", ") || "none"}` });
      });

      test("copy: messages are the terms.ts messages, in object, condition, action form, with one term per concept", async ({ page }, testInfo) => {
        await openDriverScreen(page, testInfo, screen);
        const known = new Set([
          audioFaultMessage(), backgroundNoticeMessage(), backendUnreachable(), callSignSelectHint(), directionsUnavailableMessage(),
          driverLoadingMessage(), gpsNoFix(), noCallSignsMessage(), vhfReceiptOffMessage(), vhfReceiptOffShortMessage(), wakeLockWarningMessage(),
        ]);
        const strings = await page.evaluate(() => {
          const out: { kind: string; text: string }[] = [];
          document.querySelectorAll("body *").forEach((el) => {
            if (el.closest("nextjs-portal, script, style") || el.getClientRects().length === 0) return;
            const own = Array.from(el.childNodes).filter((n) => n.nodeType === 3).map((n) => (n.textContent ?? "").trim()).filter(Boolean).join(" ");
            if (own) out.push({ kind: "text", text: own });
            const label = el.getAttribute("aria-label");
            if (label) out.push({ kind: "aria-label", text: label });
          });
          return out;
        });
        const messages = strings.filter((s) => s.kind === "text" && /[a-z]{2,}[^.]*\.\s+\S|\.$/.test(s.text) && s.text.split(/\s+/).length >= 4 && /[a-z]/.test(s.text));
        for (const m of messages) {
          expect(known.has(m.text), `message "${m.text}" is not a terms.ts message`).toBe(true);
          const sentences = m.text.split(/(?<=\.)\s+/);
          expect(sentences.length, `"${m.text}" names the object and the condition, then the action`).toBeGreaterThanOrEqual(2);
          expect(
            sentences.some((s) => /^(Tap|Reload|Keep|Check|Move|Connect|Enter|Select|Enable|Allow|Update|Use|Ask|Wait|Retry)\b/.test(s)),
            `"${m.text}" states an action`,
          ).toBe(true);
        }
        const banned = /\b(call-sign|callsign|truck number|vehicle id|docket|delivery note|waybill|load ticket|dump site|lorem|placeholder|welcome|hello)\b/i;
        for (const s of strings) expect(s.text, `${s.kind} uses a banned synonym`).not.toMatch(banned);
        // Controls are labelled with the driverLabels terms. Spot-check the one-term-per-concept pairs that appear on screen.
        const body = strings.map((s) => s.text).join("\n");
        expect(body, "uses `call sign`, not a synonym").not.toMatch(/\bcall\s?-?\s?letters\b/i);
        testInfo.annotations.push({ type: "copy", description: `${screen}: ${strings.length} strings, ${messages.length} message(s) checked` });
      });
    });
  }

  // -------------------------------------------------------------------------------------------------------------
  // UI-45.14: primary labels at least 24 px, status button labels at least 20 px bold.
  // Driver primary labels (docs/ui-review-checklist.md, note under UI-45.14).

  test("primary labels: Main call sign, load status and Active Ticket customer and job site are at least 24 px", async ({ page }, testInfo) => {
    await openDriverScreen(page, testInfo, "Main");
    await page.locator('[data-part="status-buttons"] button').nth(1).tap();
    await expect(page.locator('div[data-mode="confirmed"]')).toBeVisible({ timeout: 15_000 });
    // Confirmation line: its status text is the load status shown at 24 px too.
    const confirmed = await measureLabels(page, { status: 'div[data-mode="confirmed"] > div > span:nth-child(2)' });
    await expect(page.locator('div[data-mode="idle"]')).toBeVisible({ timeout: 15_000 });
    const m = await measureLabels(page, {
      callSign: '[data-part="summary"] header > span:first-child',
      loadStatus: 'div[data-mode="idle"] [data-tone] > span:last-child',
      customer: 'section[aria-label^="Active"] [data-label="customer"]',
      jobSite: 'section[aria-label^="Active"] [data-label="job-site"]',
      statusButton: '[data-part="status-buttons"] button > span:last-child',
    });
    const all = { ...m, confirmationStatus: confirmed.status };
    for (const [name, list] of Object.entries(all)) {
      expect(list.length, `${name} found`).toBeGreaterThan(0);
      const min = name === "statusButton" ? 20 : 24;
      for (const l of list) {
        expect(l.px, `${name} "${l.text}" size`).toBeGreaterThanOrEqual(min);
        if (name === "statusButton") expect(l.weight, `${name} weight`).toBeGreaterThanOrEqual(700);
      }
    }
    testInfo.annotations.push({
      type: "primary-labels",
      description: Object.entries(all).map(([k, v]) => `${k} ${v.map((x) => x.px).join("/")}px`).join("; "),
    });
    // The larger labels must not break the layout (Req 45.2, 45.8).
    await expectNoOverlaps(page);
    await expectNoScroll(page);
  });

  test("primary labels: CallSignSelect call sign choices and AudioFault message are at least 24 px", async ({ page }, testInfo) => {
    await openDriverScreen(page, testInfo, "CallSignSelect");
    const c = await measureLabels(page, { choice: '[data-screen="CallSignSelect"] li button > span:first-of-type' });
    expect(c.choice.length, "call sign choices").toBe(Object.keys(cfg.callSigns).length);
    for (const l of c.choice) expect(l.px, `call sign choice ${l.text}`).toBeGreaterThanOrEqual(24);
    await expectNoScroll(page);
    const faultPage = await fresh(page);
    await openDriverScreen(faultPage, testInfo, "AudioFault");
    const f = await measureLabels(faultPage, { message: '[data-screen="AudioFault"] [role="alert"]' });
    expect(f.message.length).toBe(1);
    expect(f.message[0].px, "fault message").toBeGreaterThanOrEqual(24);
    await expectNoScroll(faultPage);
    testInfo.annotations.push({ type: "primary-labels", description: `choices ${c.choice.map((x) => x.px).join("/")}px; fault message ${f.message[0].px}px` });
  });

  // -------------------------------------------------------------------------------------------------------------
  // UI-43.4, UI-43.5: numbers, call signs and status codes are monospace, and codes are uppercase.

  const monoAndUpper = (page: Page, selector: string) =>
    page.evaluate((sel) => {
      const probe = document.createElement("span");
      probe.style.fontFamily = "var(--font-mono)";
      document.body.appendChild(probe);
      const mono = getComputedStyle(probe).fontFamily;
      probe.remove();
      return {
        mono,
        items: Array.from(document.querySelectorAll(sel)).map((e) => {
          const cs = getComputedStyle(e);
          const text = (e.textContent ?? "").trim();
          return { text, family: cs.fontFamily, upper: text === text.toUpperCase() || cs.textTransform === "uppercase" };
        }),
      };
    }, selector);

  test("monospace: Main call sign, status codes, time and Ticket ID are monospace, codes uppercase", async ({ page }, testInfo) => {
    await openDriverScreen(page, testInfo, "Main");
    // The load status code shows once a status has been sent.
    await page.locator('[data-part="status-buttons"] button').nth(1).tap();
    await expect(page.locator('div[data-mode="confirmed"]')).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('div[data-mode="idle"]')).toBeVisible({ timeout: 15_000 });
    const sel = {
      callSign: '[data-part="summary"] header > span:first-child',
      loadStatus: 'div[data-mode="idle"] [data-tone] > span:last-child',
      statusButtons: '[data-part="status-buttons"] button > span:last-child',
      time: 'div[data-mode="idle"] time, div[data-mode="idle"] [data-part="time"]',
      ticketId: 'section[aria-label^="Active"] p:first-child span:nth-of-type(2)',
      volume: 'section[aria-label^="Active"] .num',
      strip: '[role="group"][aria-label="Link status"] [data-tone] > span:last-child',
    };
    for (const [name, s] of Object.entries(sel)) {
      const r = await monoAndUpper(page, s);
      if (name === "time" && r.items.length === 0) continue; // measured by the 24-hour text check below
      expect(r.items.length, `${name} found`).toBeGreaterThan(0);
      for (const i of r.items) {
        expect(i.family, `${name} "${i.text}" font`).toBe(r.mono);
        if (["callSign", "loadStatus", "statusButtons"].includes(name)) expect(i.upper, `${name} "${i.text}" uppercase`).toBe(true);
      }
    }
    const clock = await page.evaluate(() => {
      const el = Array.from(document.querySelectorAll('[data-part="summary"] *')).find((e) => e.children.length === 0 && /^\d{2}:\d{2}:\d{2}$/.test((e.textContent ?? "").trim()));
      return el ? getComputedStyle(el).fontFamily : null;
    });
    expect(clock, "time of the last status found").not.toBeNull();
    expect((await monoAndUpper(page, "body")).mono).toBe(clock);
  });

  test("monospace: MenuSheet shows no call sign or load status code, so no code needs the monospace setting", async ({ page }, testInfo) => {
    await openDriverScreen(page, testInfo, "MenuSheet");
    const text = ((await page.getByRole("dialog").textContent()) ?? "").toUpperCase();
    expect(text.length, "dialog text read").toBeGreaterThan(20);
    for (const cs of Object.keys(cfg.callSigns)) expect(text, `call sign ${cs} in the menu`).not.toContain(cs);
    for (const label of Object.values(cfg.ui.statusLabels)) expect(text, `status code ${label} in the menu`).not.toContain(label.toUpperCase());
    expect(text, "no source or destination code").not.toMatch(/\b(QRY|PLT|SITE)-\d+/);
  });

  // -------------------------------------------------------------------------------------------------------------
  // UI-48.3: status button labels are the operational terms of the System Configuration served by /api/config.

  test("labels: status buttons use the operational terms of /api/config", async ({ page, request }, testInfo) => {
    const res = await request.get("/api/config");
    expect(res.ok(), "/api/config responds").toBe(true);
    const served = (await res.json()) as { ui: { statusLabels: Record<string, string> }; callSigns: Record<string, { kind: string }> };
    expect(served.ui.statusLabels, "stub config equals the served config").toEqual(cfg.ui.statusLabels);
    for (const callSign of ["DUMP-01", "MIX-01"] as const) {
      const p = await fresh(page);
      await openDriverScreen(p, testInfo, "Main", { callSign, ticket: false, mic: "granted", gps: true, wakeLock: "granted" });
      const buttons = await p.locator('[data-part="status-buttons"] button').evaluateAll((els) =>
        els.map((b) => ({ status: b.getAttribute("data-status") ?? "", text: (b.querySelector("span:last-child")?.textContent ?? "").trim() })),
      );
      expect(buttons.length).toBe(callSign === "DUMP-01" ? 4 : 7);
      for (const b of buttons) expect(b.text, `${callSign} ${b.status}`).toBe(served.ui.statusLabels[b.status].toUpperCase());
      await p.close();
    }
  });
});
