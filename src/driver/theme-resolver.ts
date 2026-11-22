// Pure Day/Night theme resolution for the Driver App (Req 45.4).

export type ThemeMode = "auto" | "day" | "night";
export type ResolvedTheme = "day" | "night";

export interface ThemeResolverConfig {
  /** Local time `HH:mm` (America/Port_of_Spain). */
  sunriseLocal: string;
  sunsetLocal: string;
  /** Night below this lux level. */
  toNightBelow: number;
  /** Day above this lux level. */
  toDayAbove: number;
}

export interface ResolveThemeInput {
  mode: ThemeMode;
  /** Ambient light in lux, or undefined when no sensor reading is available. */
  lux?: number;
  previous: ResolvedTheme;
  /** `HH:mm` in America/Port_of_Spain. */
  nowLocal: string;
  cfg: ThemeResolverConfig;
}

export function resolveTheme(i: ResolveThemeInput): ResolvedTheme {
  // Manual mode is returned unchanged.
  if (i.mode !== "auto") return i.mode;
  // Ambient light hysteresis: between the thresholds the previous theme holds.
  if (i.lux !== undefined && Number.isFinite(i.lux)) {
    return i.lux < i.cfg.toNightBelow ? "night" : i.lux > i.cfg.toDayAbove ? "day" : i.previous;
  }
  // Sunrise and sunset fallback.
  return i.nowLocal >= i.cfg.sunriseLocal && i.nowLocal < i.cfg.sunsetLocal ? "day" : "night";
}
