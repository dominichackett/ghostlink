// Source of the inline theme script for the root layout (ghostlink-admin-maps Req 13.9). Built per request from the
// sunrise and sunset times of the active configuration. Without services (during `next build`, or before the server has
// started its configuration) it falls back to the bootstrap values of the Seed File.
import { buildThemeScript } from "../design/theme-script";
import { bootstrapTheme } from "./config/config-seed";
import { getServices } from "./container";

export interface ThemeTimes {
  sunriseLocal: string;
  sunsetLocal: string;
}

export interface ThemeTimesSource {
  /** Times of the active configuration. Throws while no configuration is active. */
  active: () => ThemeTimes;
  /** Bootstrap values, used only when `active` throws. */
  fallback: () => ThemeTimes;
}

const defaultSource: ThemeTimesSource = {
  active: () => {
    const { sunriseLocal, sunsetLocal } = getServices().config.get().ui;
    return { sunriseLocal, sunsetLocal };
  },
  fallback: bootstrapTheme,
};

/** The `<script>` body for this request. Never throws. */
export function themeScriptForRequest(source: ThemeTimesSource = defaultSource): string {
  let times: ThemeTimes;
  try {
    times = source.active();
  } catch {
    times = source.fallback();
  }
  return buildThemeScript(times);
}
