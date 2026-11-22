import { describe, expect, it } from "vitest";
import { resolveTheme } from "../../src/driver/theme-resolver";
import { ThemeController, THEME_MODE_STORAGE_KEY } from "../../src/driver/theme-controller";
import { readDashboardTheme, writeDashboardTheme } from "../../src/dashboard/theme-store";
import { buildThemeScript } from "../../src/design/theme-script";

const cfg = { sunriseLocal: "06:00", sunsetLocal: "18:30", toNightBelow: 10, toDayAbove: 50, holdSec: 5 };

function mem() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
}
function attrs() {
  const a: Record<string, string> = {};
  return { a, setAttribute: (k: string, v: string) => void (a[k] = v) };
}
// 2024-01-01 15:00 UTC is 11:00 in Port of Spain (UTC-4); 03:00 UTC is 23:00 the day before.
const NOON = Date.UTC(2024, 0, 1, 15, 0, 0);
const NIGHT = Date.UTC(2024, 0, 1, 3, 0, 0);

describe("resolveTheme (Req 45.4)", () => {
  it("returns manual mode unchanged", () => {
    expect(resolveTheme({ mode: "night", lux: 1000, previous: "day", nowLocal: "12:00", cfg })).toBe("night");
  });
  it("applies lux hysteresis", () => {
    expect(resolveTheme({ mode: "auto", lux: 5, previous: "day", nowLocal: "12:00", cfg })).toBe("night");
    expect(resolveTheme({ mode: "auto", lux: 30, previous: "night", nowLocal: "12:00", cfg })).toBe("night");
    expect(resolveTheme({ mode: "auto", lux: 30, previous: "day", nowLocal: "03:00", cfg })).toBe("day");
    expect(resolveTheme({ mode: "auto", lux: 80, previous: "night", nowLocal: "03:00", cfg })).toBe("day");
  });
  it("falls back to sunrise and sunset", () => {
    expect(resolveTheme({ mode: "auto", previous: "night", nowLocal: "06:00", cfg })).toBe("day");
    expect(resolveTheme({ mode: "auto", previous: "day", nowLocal: "18:30", cfg })).toBe("night");
  });
});

describe("ThemeController (Req 45.3, 45.5, 45.6)", () => {
  it("defaults to auto and applies the time-based theme and theme-color", () => {
    const root = attrs();
    const meta = attrs();
    const c = new ThemeController({ cfg, storage: mem(), root, meta, now: () => NOON });
    expect(c.mode).toBe("auto");
    expect(root.a["data-theme"]).toBe("driver-day");
    expect(meta.a.content).toBeTruthy();
  });
  it("toggle persists a manual mode and applies at once; setMode auto returns to automatic", () => {
    const storage = mem();
    const root = attrs();
    const c = new ThemeController({ cfg, storage, root, meta: attrs(), now: () => NOON });
    c.toggle();
    expect(root.a["data-theme"]).toBe("driver-night");
    expect(storage.getItem(THEME_MODE_STORAGE_KEY)).toBe("night");
    c.setMode("auto");
    expect(root.a["data-theme"]).toBe("driver-day");
  });
  it("switches on a lux reading only after the hold time", () => {
    let t = NOON;
    const root = attrs();
    const c = new ThemeController({ cfg, storage: mem(), root, meta: attrs(), now: () => t });
    c.onLuxSample(2);
    expect(root.a["data-theme"]).toBe("driver-day");
    t += 5000;
    c.onLuxSample(2);
    expect(root.a["data-theme"]).toBe("driver-night");
  });
  it("rechecks the time fallback", () => {
    let t = NOON;
    const root = attrs();
    const c = new ThemeController({ cfg, storage: mem(), root, meta: attrs(), now: () => t });
    t = NIGHT;
    c.recheck();
    expect(root.a["data-theme"]).toBe("driver-night");
  });
});

describe("Dashboard theme store and inline script (Req 45.5, 46.3)", () => {
  it("defaults to dash-dark and persists dash-light", () => {
    const s = mem();
    const root = attrs();
    expect(readDashboardTheme(s)).toBe("dash-dark");
    writeDashboardTheme("dash-light", s, root);
    expect(readDashboardTheme(s)).toBe("dash-light");
    expect(root.a["data-theme"]).toBe("dash-light");
  });
  it("builds a script that sets data-theme and theme-color", () => {
    const src = buildThemeScript({ sunriseLocal: "06:00", sunsetLocal: "18:30" });
    expect(src).toContain("ghostlink_theme_mode");
    expect(src).toContain("ghostlink_dash_theme");
    expect(src).toContain('setAttribute("data-theme"');
    expect(() => new Function(src)).not.toThrow();
  });
});
