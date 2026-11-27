// Driver App Day/Night theme controller (Req 45.3, 45.4, 45.5, 45.6).
// Side effects (storage, DOM, sensor, timers) are injected so the logic runs in Node.

import { formatLocalTime } from "../copy/format";
import { resolveToken } from "../design/tokens";
import { resolveTheme, type ResolvedTheme, type ThemeMode, type ThemeResolverConfig } from "./theme-resolver";

export const THEME_MODE_STORAGE_KEY = "ghostlink_theme_mode";
export const DEFAULT_THEME_MODE: ThemeMode = "auto";
export const LUX_SAMPLE_MS = 1000;
export const TIME_RECHECK_MS = 60_000;

export const THEME_NAME = { day: "driver-day", night: "driver-night" } as const;

export interface ThemeControllerConfig extends ThemeResolverConfig {
  /** Seconds a new ambient light condition must hold before the theme switches. */
  holdSec: number;
}

interface AttrTarget {
  setAttribute(name: string, value: string): void;
}

export interface LightSensorLike {
  illuminance?: number | null;
  start(): void;
  stop(): void;
  addEventListener?(type: "reading" | "error", fn: () => void): void;
}

export interface ThemeControllerDeps {
  cfg: ThemeControllerConfig;
  storage?: Pick<Storage, "getItem" | "setItem"> | null;
  /** The `<html>` element. */
  root?: AttrTarget | null;
  /** The `<meta name="theme-color">` element. */
  meta?: AttrTarget | null;
  /** Returns a started-ready sensor, or null when `AmbientLightSensor` is unavailable. */
  createSensor?: (() => LightSensorLike | null) | null;
  now?: () => number;
  setInterval?: (fn: () => void, ms: number) => unknown;
  clearInterval?: (handle: unknown) => void;
  /** Registers a callback for the page becoming visible. Returns an unsubscribe function. */
  onVisible?: ((fn: () => void) => () => void) | null;
}

export class ThemeController {
  private modeValue: ThemeMode;
  private themeValue: ResolvedTheme;
  private pending: { theme: ResolvedTheme; sinceMs: number } | null = null;
  private lastLux: number | undefined;
  private listeners = new Set<() => void>();
  private handles: unknown[] = [];
  private sensor: LightSensorLike | null = null;
  private unsubVisible: (() => void) | null = null;
  private cfg: ThemeControllerConfig;
  private readonly storage: ThemeControllerDeps["storage"];
  private readonly root: AttrTarget | null;
  private readonly meta: AttrTarget | null;
  private readonly now: () => number;
  private readonly setIv: NonNullable<ThemeControllerDeps["setInterval"]>;
  private readonly clearIv: NonNullable<ThemeControllerDeps["clearInterval"]>;
  private readonly deps: ThemeControllerDeps;

  constructor(deps: ThemeControllerDeps) {
    this.deps = deps;
    this.cfg = deps.cfg;
    this.storage = deps.storage !== undefined ? deps.storage : safeLocalStorage();
    this.root = deps.root !== undefined ? deps.root : typeof document !== "undefined" ? document.documentElement : null;
    this.meta =
      deps.meta !== undefined
        ? deps.meta
        : typeof document !== "undefined"
          ? ensureThemeColorMeta()
          : null;
    this.now = deps.now ?? Date.now;
    this.setIv = deps.setInterval ?? ((fn, ms) => setInterval(fn, ms));
    this.clearIv = deps.clearInterval ?? ((h) => clearInterval(h as ReturnType<typeof setInterval>));
    this.modeValue = this.readMode();
    this.themeValue = this.evaluate("night");
    this.apply();
  }

  get mode(): ThemeMode {
    return this.modeValue;
  }

  get theme(): ResolvedTheme {
    return this.themeValue;
  }

  getSnapshot = (): { mode: ThemeMode; theme: ResolvedTheme } => ({ mode: this.modeValue, theme: this.themeValue });

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** Sets the mode, stores it and applies the resulting theme at once. */
  setMode(mode: ThemeMode): void {
    this.modeValue = mode;
    try {
      this.storage?.setItem(THEME_MODE_STORAGE_KEY, mode);
    } catch {
      // Storage unavailable: the mode applies for this session only.
    }
    this.pending = null;
    this.themeValue = this.evaluate(this.themeValue);
    this.apply();
  }

  /** Header button: switch to the opposite of the current theme as a manual mode. */
  toggle(): void {
    this.setMode(this.themeValue === "day" ? "night" : "day");
  }

  /** One ambient light reading. A change applies after it holds for `holdSec`. */
  onLuxSample(lux: number | undefined): void {
    this.lastLux = lux;
    if (this.modeValue !== "auto" || lux === undefined) {
      this.pending = null;
      return;
    }
    const candidate = this.evaluate(this.themeValue);
    if (candidate === this.themeValue) {
      this.pending = null;
      return;
    }
    const t = this.now();
    if (!this.pending || this.pending.theme !== candidate) this.pending = { theme: candidate, sinceMs: t };
    if (t - this.pending.sinceMs >= this.cfg.holdSec * 1000) {
      this.pending = null;
      this.themeValue = candidate;
      this.apply();
    }
  }

  /**
   * New sunrise, sunset or light thresholds from a configuration change. Re-evaluates the theme without a reload; a change
   * from a light reading still waits for the hold time (ghostlink-admin-maps Req 13.8).
   */
  updateConfig(cfg: ThemeControllerConfig): void {
    this.cfg = cfg;
    this.pending = null;
    if (this.lastLux !== undefined) this.onLuxSample(this.lastLux);
    else this.recheck();
  }

  /** Time fallback check. Runs every 60 s and when the page becomes visible. */
  recheck(): void {
    if (this.modeValue !== "auto" || this.lastLux !== undefined) return;
    const next = this.evaluate(this.themeValue);
    if (next !== this.themeValue) {
      this.themeValue = next;
      this.apply();
    }
  }

  start(): void {
    this.stop();
    this.handles.push(this.setIv(() => this.recheck(), TIME_RECHECK_MS));
    this.unsubVisible = this.deps.onVisible !== undefined ? (this.deps.onVisible?.(() => this.recheck()) ?? null) : defaultOnVisible(() => this.recheck());
    const sensor = this.deps.createSensor !== undefined ? this.deps.createSensor?.() ?? null : defaultSensor();
    if (sensor) {
      try {
        this.sensor = sensor;
        sensor.addEventListener?.("error", () => {
          this.lastLux = undefined;
        });
        sensor.start();
        this.handles.push(
          this.setIv(() => {
            const v = sensor.illuminance;
            this.onLuxSample(typeof v === "number" ? v : undefined);
          }, LUX_SAMPLE_MS),
        );
      } catch {
        this.sensor = null;
      }
    }
    this.recheck();
  }

  stop(): void {
    for (const h of this.handles) this.clearIv(h);
    this.handles = [];
    this.unsubVisible?.();
    this.unsubVisible = null;
    try {
      this.sensor?.stop();
    } catch {
      // Already stopped.
    }
    this.sensor = null;
  }

  private evaluate(previous: ResolvedTheme): ResolvedTheme {
    return resolveTheme({
      mode: this.modeValue,
      lux: this.lastLux,
      previous,
      nowLocal: formatLocalTime(this.now()).slice(0, 5),
      cfg: this.cfg,
    });
  }

  private readMode(): ThemeMode {
    try {
      const v = this.storage?.getItem(THEME_MODE_STORAGE_KEY);
      return v === "day" || v === "night" || v === "auto" ? v : DEFAULT_THEME_MODE;
    } catch {
      return DEFAULT_THEME_MODE;
    }
  }

  /** Sets `data-theme` and the theme-color meta with no transition, then notifies. */
  private apply(): void {
    const name = THEME_NAME[this.themeValue];
    this.root?.setAttribute("data-theme", name);
    const color = resolveToken(name, "bg");
    if (color) this.meta?.setAttribute("content", color);
    for (const l of [...this.listeners]) l();
  }
}

function safeLocalStorage(): Storage | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

function ensureThemeColorMeta(): AttrTarget {
  let el = document.querySelector('meta[name="theme-color"]');
  if (!el) {
    el = document.createElement("meta");
    el.setAttribute("name", "theme-color");
    document.head.appendChild(el);
  }
  return el;
}

function defaultOnVisible(fn: () => void): (() => void) | null {
  if (typeof document === "undefined") return null;
  const h = () => {
    if (document.visibilityState === "visible") fn();
  };
  document.addEventListener("visibilitychange", h);
  return () => document.removeEventListener("visibilitychange", h);
}

function defaultSensor(): LightSensorLike | null {
  const Ctor = (globalThis as { AmbientLightSensor?: new (o?: { frequency: number }) => LightSensorLike })
    .AmbientLightSensor;
  if (typeof Ctor !== "function") return null;
  try {
    return new Ctor({ frequency: 1 });
  } catch {
    return null;
  }
}
