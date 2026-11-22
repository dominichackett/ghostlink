import { describe, expect, it } from "vitest";
import {
  FeedbackService,
  CONFIRMATION_MS,
  VIBRATION_PULSE_MS,
  VIBRATION_STORAGE_KEY,
} from "../../src/driver/feedback-service";
import { ThemeController, THEME_MODE_STORAGE_KEY } from "../../src/driver/theme-controller";
import { buildThemeScript } from "../../src/design/theme-script";

function mem() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
}

function setup(over: { storage?: ReturnType<typeof mem> | null; vibrate?: ((p: number) => boolean) | null; def?: boolean } = {}) {
  const calls: number[] = [];
  const timers: { fn: () => void; ms: number; cleared: boolean }[] = [];
  const svc = new FeedbackService({
    vibrationDefault: over.def ?? true,
    storage: over.storage === undefined ? mem() : over.storage,
    vibrate: over.vibrate === undefined ? (p) => (calls.push(p), true) : over.vibrate,
    setTimer: (fn, ms) => {
      const t = { fn, ms, cleared: false };
      timers.push(t);
      return t;
    },
    clearTimer: (h) => void ((h as { cleared: boolean }).cleared = true),
    now: () => Date.UTC(2024, 0, 1, 15, 0, 0),
  });
  return { svc, calls, timers };
}

describe("FeedbackService (Req 45.10, 45.11, 45.12)", () => {
  it("renders the pressed state synchronously on pointerdown and clears it on pointerEnd", () => {
    const { svc } = setup();
    let seen: string | null = "unset";
    svc.subscribe(() => (seen = svc.getSnapshot().pressedKey));
    svc.pointerDown("LOADED");
    expect(seen).toBe("LOADED");
    svc.pointerEnd();
    expect(svc.getSnapshot().pressedKey).toBeNull();
  });

  it("shows the confirmation for 5 s then clears it and keeps the last sent time", () => {
    const { svc, timers } = setup();
    svc.confirmSent("Loaded", "VHF");
    const snap = svc.getSnapshot();
    expect(snap.confirmation?.text).toBe("SENT: LOADED / VHF");
    expect(snap.confirmation?.sentAtLocal).toBe("11:00:00");
    expect(timers[0].ms).toBe(CONFIRMATION_MS);
    timers[0].fn();
    expect(svc.getSnapshot().confirmation).toBeNull();
    expect(svc.getSnapshot().lastSentAtMs).toBe(snap.lastSentAtMs);
    expect(svc.getSnapshot().lastSentAtMs).not.toBeNull();
  });

  it("restarts the timer when a second send arrives", () => {
    const { svc, timers } = setup();
    svc.confirmSent("Loaded", "VHF");
    svc.confirmSent("Delivered", "INTERNET");
    expect(timers[0].cleared).toBe(true);
    expect(svc.getSnapshot().confirmation?.text).toBe("SENT: DELIVERED / INTERNET");
  });

  it("vibrates once with 50 per send", () => {
    const { svc, calls } = setup();
    svc.confirmSent("Loaded", "VHF");
    expect(calls).toEqual([VIBRATION_PULSE_MS]);
    expect(VIBRATION_PULSE_MS).toBe(50);
  });

  it("skips vibration when the setting is off and persists it in localStorage", () => {
    const storage = mem();
    const { svc, calls } = setup({ storage });
    svc.setVibrationEnabled(false);
    expect(storage.getItem(VIBRATION_STORAGE_KEY)).toBe("off");
    expect(svc.vibrationEnabled).toBe(false);
    svc.confirmSent("Loaded", "VHF");
    expect(calls).toEqual([]);
    svc.setVibrationEnabled(true);
    expect(storage.getItem(VIBRATION_STORAGE_KEY)).toBe("on");
    svc.confirmSent("Loaded", "VHF");
    expect(calls).toEqual([50]);
  });

  it("skips vibration without throwing when the API is missing", () => {
    const { svc } = setup({ vibrate: null });
    expect(() => svc.confirmSent("Loaded", "VHF")).not.toThrow();
    expect(svc.getSnapshot().confirmation).not.toBeNull();
  });

  it("uses the configured default when nothing is stored", () => {
    expect(setup({ def: false }).svc.vibrationEnabled).toBe(false);
    expect(setup({ def: true }).svc.vibrationEnabled).toBe(true);
  });
});

describe("theme persistence and inline script (Req 45.3, 45.5)", () => {
  const cfg = { sunriseLocal: "06:00", sunsetLocal: "18:30", toNightBelow: 10, toDayAbove: 50, holdSec: 5 };
  const NOON = Date.UTC(2024, 0, 1, 15, 0, 0);
  const attrs = () => {
    const a: Record<string, string> = {};
    return { a, setAttribute: (k: string, v: string) => void (a[k] = v) };
  };

  it("a new controller on the same storage restores the saved mode", () => {
    const storage = mem();
    new ThemeController({ cfg, storage, root: attrs(), meta: attrs(), now: () => NOON }).toggle();
    const root = attrs();
    const c = new ThemeController({ cfg, storage, root, meta: attrs(), now: () => NOON });
    expect(c.mode).toBe("night");
    expect(root.a["data-theme"]).toBe("driver-night");
    expect(storage.getItem(THEME_MODE_STORAGE_KEY)).toBe("night");
  });

  function runScript(pathname: string, store: Record<string, string>, now: number) {
    const root = attrs();
    const metaEl = attrs();
    const doc = {
      documentElement: root,
      querySelector: () => metaEl,
      createElement: () => metaEl,
      head: { appendChild: () => undefined },
    };
    const RealDate = Date;
    const fakeDate = class extends RealDate {
      constructor() {
        super(now);
      }
    } as unknown as DateConstructor;
    const src = buildThemeScript({ sunriseLocal: "06:00", sunsetLocal: "18:30" });
    new Function("document", "location", "localStorage", "Date", src)(
      doc,
      { pathname },
      { getItem: (k: string) => store[k] ?? null },
      fakeDate,
    );
    return { root, metaEl };
  }

  it("sets data-theme and theme-color from the saved driver mode", () => {
    const { root, metaEl } = runScript("/driver", { ghostlink_theme_mode: "night" }, NOON);
    expect(root.a["data-theme"]).toBe("driver-night");
    expect(metaEl.a.content).toBeTruthy();
  });

  it("uses the clock in auto mode and the stored Dashboard theme on /dashboard", () => {
    expect(runScript("/driver", {}, NOON).root.a["data-theme"]).toBe("driver-day");
    expect(runScript("/dashboard", { ghostlink_dash_theme: "dash-light" }, NOON).root.a["data-theme"]).toBe("dash-light");
    expect(runScript("/dashboard", {}, NOON).root.a["data-theme"]).toBe("dash-dark");
  });
});
