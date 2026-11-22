// Text of the development-only Style Guide at /styleguide (Req 50.10).
import type { ThemeName } from "../design/tokens";

export const STYLE_GUIDE_COPY = {
  title: "STYLE GUIDE",
  intro:
    "Design tokens and custom components in each theme and state. This page is served in development only and answers 404 in production.",
  tokens: "TOKENS",
  components: "COMPONENTS",
  colour: "COLOUR",
  map: "MAP COLOUR",
  typeScale: "TYPE SCALE",
  fontFamilies: "FONT FAMILIES",
  spacing: "SPACING",
  radius: "RADIUS",
  elevation: "ELEVATION",
  motion: "MOTION",
  iconSizes: "ICON SIZES",
  ratioNote: "Ratio is the contrast of the token against the theme background.",
  typeLead: "Load",
  typePour: "pour",
  weights: "WEIGHT",
  driverOnly: "Driver App themes only.",
  dashboardOnly: "Dashboard themes only. Marker colours are not defined in the Driver themes.",
  elevationNote: "Overlays only. Panels are separated by a 1 px rule.",
  motionNote: "Maximum 200 ms. Reduced motion sets every duration to 0 ms.",
  overlayNote: "Overlays render in a portal outside the theme wrapper. Open them with the buttons to review them.",
  notShown: "n/a",
} as const;

export const THEME_HEADINGS: Record<ThemeName, string> = {
  "driver-day": "DRIVER DAY",
  "driver-night": "DRIVER NIGHT",
  "dash-dark": "DASHBOARD DARK",
  "dash-light": "DASHBOARD LIGHT",
};

/** The states each component is shown in (Req 50.10). */
export const COMPONENT_STATES = ["idle", "pressed", "focus", "disabled", "loading", "empty", "error", "offline"] as const;
export type ComponentState = (typeof COMPONENT_STATES)[number];

export const STATE_LABELS: Record<ComponentState, string> = {
  idle: "IDLE",
  pressed: "PRESSED",
  focus: "FOCUS",
  disabled: "DISABLED",
  loading: "LOADING",
  empty: "EMPTY",
  error: "ERROR",
  offline: "OFFLINE",
};

export const GROUP_HEADINGS = {
  buttons: "BUTTONS",
  status: "STATUS",
  inputs: "INPUTS",
  driver: "DRIVER APP",
  panels: "PANELS",
  alerts: "ALERTS",
  table: "TABLE",
  map: "MAP MARKERS",
  primitives: "PRIMITIVES",
} as const;
