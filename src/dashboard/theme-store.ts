// Dashboard theme persistence per browser (Req 46.3).

export const DASH_THEME_STORAGE_KEY = "ghostlink_dash_theme";
export type DashboardTheme = "dash-dark" | "dash-light";
export const DEFAULT_DASH_THEME: DashboardTheme = "dash-dark";

type StorageLike = Pick<Storage, "getItem" | "setItem">;

function defaultStorage(): StorageLike | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

export function readDashboardTheme(storage: StorageLike | null = defaultStorage()): DashboardTheme {
  try {
    const v = storage?.getItem(DASH_THEME_STORAGE_KEY);
    return v === "dash-light" ? "dash-light" : DEFAULT_DASH_THEME;
  } catch {
    return DEFAULT_DASH_THEME;
  }
}

/** Stores the theme and, when a root element is given, applies it at once. */
export function writeDashboardTheme(
  theme: DashboardTheme,
  storage: StorageLike | null = defaultStorage(),
  root?: { setAttribute(name: string, value: string): void } | null,
): void {
  try {
    storage?.setItem(DASH_THEME_STORAGE_KEY, theme);
  } catch {
    // Storage unavailable: the theme applies for this session only.
  }
  root?.setAttribute("data-theme", theme);
}
