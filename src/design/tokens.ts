/**
 * Design tokens: the single source of every visual value (Req 41.1, 41.2).
 * `scripts/build-tokens.ts` writes `tokens.css` from `toCssVariables()`.
 * Values come from the UI Design System tables in design.md.
 */

export type ThemeName = "driver-day" | "driver-night" | "dash-dark" | "dash-light";
export const THEME_NAMES: readonly ThemeName[] = ["driver-day", "driver-night", "dash-dark", "dash-light"];
export const DASHBOARD_THEMES: readonly ThemeName[] = ["dash-dark", "dash-light"];

/** Graphite (dark end) to steel (light end). The only neutral greys. */
export const neutral = {
  "1000": "#07090A", "950": "#0B0F12", "925": "#0F1316", "900": "#101417", "875": "#14191D",
  "850": "#171C20", "800": "#1F262B", "750": "#232B30", "700": "#2C353B", "650": "#33404A",
  "600": "#47535C", "550": "#5B6770", "500": "#6B7882", "400": "#A3AEB6", "300": "#C5CCD1",
  "250": "#D9DEE1", "200": "#E6EAED", "150": "#E9ECEE", "100": "#F4F5F6", "050": "#F7F8F9", "000": "#FFFFFF",
} as const;

/** Signal Lime, the one brand accent hue. Marks focus, selection and primary buttons, never a status. */
export const lime = { "300": "#C2DD2E", "400": "#A9C226", "700": "#4F6A00", "800": "#3E5600", "900": "#2B3A00" } as const;

export const LOAD_STATUS_COLOR_TOKENS = [
  "status-loaded", "status-en-route", "status-dumped", "status-returning",
  "status-arrived", "status-pour-started", "status-pour-complete", "status-returned",
] as const;
export const SEVERITY_COLOR_TOKENS = ["severity-info", "severity-warning", "severity-critical"] as const;
export const DELIVERY_COLOR_TOKENS = ["delivery-pending", "delivery-delivered", "delivery-undelivered"] as const;

/** Colour tokens every theme defines. */
export const CORE_COLOR_TOKENS = [
  "bg", "surface", "surface-raised", "surface-pressed", "text", "text-muted", "border", "border-subtle",
  "accent", "on-accent", "focus",
  ...LOAD_STATUS_COLOR_TOKENS, ...SEVERITY_COLOR_TOKENS, "no-contact", ...DELIVERY_COLOR_TOKENS,
] as const;
/** Colour tokens only the dashboard themes define ("not used" in the Driver themes). */
export const DASHBOARD_ONLY_COLOR_TOKENS = [
  "surface-hover", "marker-glyph", "marker-outline", "shadow",
  "marker-outline-imagery-light", "marker-outline-imagery-dark", "map-label-plate", "map-label-on-imagery",
] as const;

/**
 * Relative luminance range of the satellite imagery, the design worst case: dense forest and water at `min`,
 * bare quarry rock and cloud at `max` (Req 19.2). The Imagery Pipeline warns when a measured 2nd or 98th percentile
 * falls outside it.
 */
export const IMAGERY_LUMINANCE = { min: 0.01, max: 0.65 } as const;
export const MAP_TOKENS = [
  "map-land", "map-water", "map-park", "map-building", "map-road-minor", "map-road-major",
  "map-road-casing", "map-boundary", "map-label", "map-water-label",
] as const;

export type CoreColorToken = (typeof CORE_COLOR_TOKENS)[number];
export type DashboardOnlyColorToken = (typeof DASHBOARD_ONLY_COLOR_TOKENS)[number];
export type ColorToken = CoreColorToken | DashboardOnlyColorToken;
export type MapToken = (typeof MAP_TOKENS)[number];
export type LoadStatusColorToken = (typeof LOAD_STATUS_COLOR_TOKENS)[number];

export interface ThemeTokens {
  color: Record<CoreColorToken, string> & Partial<Record<DashboardOnlyColorToken, string>>;
  /** Basemap colours, dashboard themes only. */
  map?: Record<MapToken, string>;
}

/** Delivery states are aliases of these tokens (design.md, Status colours per theme). */
export const DELIVERY_ALIASES: Record<(typeof DELIVERY_COLOR_TOKENS)[number], ColorToken> = {
  "delivery-pending": "severity-info",
  "delivery-delivered": "status-loaded",
  "delivery-undelivered": "severity-critical",
};

type RawColors = Omit<ThemeTokens["color"], (typeof DELIVERY_COLOR_TOKENS)[number]>;

function withDelivery(raw: RawColors): ThemeTokens["color"] {
  const out = { ...raw } as ThemeTokens["color"];
  for (const key of DELIVERY_COLOR_TOKENS) {
    (out as Record<string, string>)[key] = (raw as Record<string, string>)[DELIVERY_ALIASES[key]];
  }
  return out;
}

const n = neutral;
const l = lime;

export const themes: Record<ThemeName, ThemeTokens> = {
  "driver-day": {
    color: withDelivery({
      bg: n["100"], surface: n["000"], "surface-raised": n["000"], "surface-pressed": n["300"],
      text: n["950"], "text-muted": n["650"], border: n["550"], "border-subtle": n["300"],
      accent: l["800"], "on-accent": "#FFFFFF", focus: n["950"],
      "status-loaded": "#12683A", "status-en-route": "#1553A0", "status-dumped": "#7A5F00",
      "status-returning": "#4D5963", "status-arrived": "#9E4A06", "status-pour-started": "#5E37A3",
      "status-pour-complete": "#07695F", "status-returned": "#6E4527",
      "severity-info": "#1553A0", "severity-warning": "#7A5F00", "severity-critical": "#B01A0C",
      "no-contact": n["950"],
    }),
  },
  "driver-night": {
    color: withDelivery({
      bg: n["1000"], surface: n["900"], "surface-raised": n["850"], "surface-pressed": n["700"],
      text: n["250"], "text-muted": n["400"], border: n["500"], "border-subtle": n["750"],
      accent: l["400"], "on-accent": "#0A0D05", focus: l["400"],
      "status-loaded": "#4CC585", "status-en-route": "#68AEF0", "status-dumped": "#E8CB4A",
      "status-returning": "#A9B3BA", "status-arrived": "#F29A4A", "status-pour-started": "#B79AEE",
      "status-pour-complete": "#3CCABD", "status-returned": "#C99467",
      "severity-info": "#68AEF0", "severity-warning": "#E8CB4A", "severity-critical": "#FF7A6E",
      "no-contact": n["250"],
    }),
  },
  "dash-dark": {
    color: withDelivery({
      bg: n["925"], surface: n["850"], "surface-raised": n["800"], "surface-pressed": n["700"],
      "surface-hover": n["800"],
      text: n["200"], "text-muted": n["400"], border: n["500"], "border-subtle": n["700"],
      accent: l["300"], "on-accent": "#10150A", focus: l["300"],
      "marker-glyph": n["925"], "marker-outline": n["200"], shadow: "rgb(0 0 0 / 0.55)",
      "marker-outline-imagery-light": n["200"], "marker-outline-imagery-dark": n["1000"],
      "map-label-plate": n["950"], "map-label-on-imagery": n["100"],
      "status-loaded": "#3DBA72", "status-en-route": "#4D9DE8", "status-dumped": "#E8C93A",
      "status-returning": "#9AA5AD", "status-arrived": "#F08C32", "status-pour-started": "#A987E8",
      "status-pour-complete": "#2CBFB1", "status-returned": "#B98156",
      "severity-info": "#4D9DE8", "severity-warning": "#E8C93A", "severity-critical": "#FF6B5E",
      "no-contact": n["200"],
    }),
    map: {
      "map-land": n["875"], "map-water": "#0E2A3A", "map-park": "#17221C", "map-building": n["800"],
      "map-road-minor": n["700"], "map-road-major": "#4A5760", "map-road-casing": n["925"],
      "map-boundary": n["500"], "map-label": n["300"], "map-water-label": "#7FA6BF",
    },
  },
  "dash-light": {
    color: withDelivery({
      bg: n["150"], surface: n["050"], "surface-raised": n["000"], "surface-pressed": n["300"],
      "surface-hover": n["150"],
      text: n["875"], "text-muted": n["600"], border: n["500"], "border-subtle": n["300"],
      accent: l["700"], "on-accent": "#FFFFFF", focus: l["900"],
      "marker-glyph": "#FFFFFF", "marker-outline": n["875"], shadow: "rgb(0 0 0 / 0.25)",
      "marker-outline-imagery-light": n["000"], "marker-outline-imagery-dark": n["950"],
      "map-label-plate": n["050"], "map-label-on-imagery": n["875"],
      "status-loaded": "#1B7F47", "status-en-route": "#1F63B5", "status-dumped": "#8A6D00",
      "status-returning": "#5C6872", "status-arrived": "#B4560A", "status-pour-started": "#6F45B8",
      "status-pour-complete": "#0B7F76", "status-returned": "#7E5230",
      "severity-info": "#1F63B5", "severity-warning": "#8A6D00", "severity-critical": "#C21F10",
      "no-contact": n["875"],
    }),
    map: {
      "map-land": n["200"], "map-water": "#B7CEDB", "map-park": "#D7E3D2", "map-building": "#D3D9DD",
      "map-road-minor": "#FFFFFF", "map-road-major": "#FFFFFF", "map-road-casing": "#9AA6AE",
      "map-boundary": n["550"], "map-label": n["875"], "map-water-label": "#244A60",
    },
  },
};

/** Layout tokens for the dashboard grid (wide 1600 px and wider, compact below). */
export const layout = {
  breakpoint: 1600,
  /** Below this viewport width the panels stack in one column (WCAG 1.4.10 reflow, Req 49.7). CSS media queries cannot read variables, so `console.module.css` repeats the number. */
  stackBelow: 800,
  wide: {
    "col-a": "720px", "col-b": "1fr", "col-c": "440px", header: "40px", footer: "24px", gap: "8px", nav: "240px",
    "rows-a": "62fr 38fr", "rows-b": "54fr 46fr", "rows-c": "56fr 44fr",
    /** Height of the top panel of each column. The bottom panel takes the rest after one gap. */
    "top-a": "calc((100% - var(--layout-gap)) * 0.62)", "top-b": "calc((100% - var(--layout-gap)) * 0.54)", "top-c": "calc((100% - var(--layout-gap)) * 0.56)",
  },
  compact: {
    "col-a": "500px", "col-b": "1fr", "col-c": "304px", header: "40px", footer: "24px", gap: "8px", nav: "240px",
    "rows-a": "400px 1fr", "rows-b": "300px 1fr", "rows-c": "400px 1fr",
    "top-a": "400px", "top-b": "300px", "top-c": "400px",
  },
} as const;

export const scale = {
  /** [font size px, line height px] */
  type: { xs: [12, 16], sm: [13, 18], md: [14, 20], lg: [16, 22], xl: [20, 26], "2xl": [24, 30], "3xl": [32, 38], "4xl": [44, 50] },
  /** --space-0 .. --space-9 */
  space: [0, 2, 4, 8, 12, 16, 24, 32, 48, 64],
  /** Plus --radius-lamp: 50%, used by StatusLamp only. */
  radius: { 0: 0, 1: 2, 2: 4, 3: 6 },
  radiusLamp: "50%",
  border: { 1: 1, 2: 2, 3: 3 },
  /** Blur is at most 8 px. Colour comes from --color-shadow. */
  elevation: { none: "none", "overlay-1": "0 2px 4px", "overlay-2": "0 4px 8px" },
  /** ms, 200 is the maximum (Req 45.13). */
  motion: { instant: 0, fast: 80, base: 120, slow: 200 },
  easing: "cubic-bezier(0.2, 0, 0, 1)",
  size: { statusButton: 64, target: 48, keypadKey: 56, gap: 12, rowCompact: 28, rowMax: 32, focusWidth: 3, focusOffset: 2, dialogWidth: 512, dialogMapWidth: 1080, pickerMinWidth: 400, pickerMinHeight: 300, stackPanel: 320, menuMin: 160, selectMin: 128, tooltipMax: 320, bearingArrow: 80 },
  icon: { sm: 16, md: 20, lg: 24, xl: 32, xxl: 40 },
  weight: { regular: 400, medium: 500, semibold: 600, bold: 700 },
  tracking: { caps: "0.04em" },
} as const;

/** Font stacks: the Plex variable plus a generic terminator that is never drawn (Req 42.11, 43.2). */
export const fonts = {
  sans: "var(--ff-plex-sans), sans-serif",
  mono: "var(--ff-plex-mono), monospace",
} as const;

// ---------------------------------------------------------------------------
// Contrast (WCAG 2.x)
// ---------------------------------------------------------------------------

export interface Rgb { r: number; g: number; b: number; a: number }

export function parseColor(value: string): Rgb {
  const v = value.trim();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(v);
  if (hex) {
    let h = hex[1];
    if (h.length === 3) h = h.split("").map((c) => c + c).join("");
    return { r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16), a: 1 };
  }
  const rgb = /^rgb\(\s*(\d+)\s+(\d+)\s+(\d+)(?:\s*\/\s*([\d.]+))?\s*\)$/i.exec(v);
  if (rgb) return { r: +rgb[1], g: +rgb[2], b: +rgb[3], a: rgb[4] === undefined ? 1 : +rgb[4] };
  throw new Error(`Unsupported colour value: ${value}`);
}

function channel(c: number): number {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

export function relativeLuminance(color: string): number {
  const { r, g, b } = parseColor(color);
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

export function contrastRatio(fg: string, bg: string): number {
  const a = relativeLuminance(fg);
  const b = relativeLuminance(bg);
  const [hi, lo] = a >= b ? [a, b] : [b, a];
  return (hi + 0.05) / (lo + 0.05);
}

/** Contrast ratio of a colour against a surface given only by its relative luminance, such as imagery. */
export function contrastAgainstLuminance(fg: string, luminance: number): number {
  const a = relativeLuminance(fg);
  const [hi, lo] = a >= luminance ? [a, luminance] : [luminance, a];
  return (hi + 0.05) / (lo + 0.05);
}

export interface ContrastPair {
  /** Token key: a ColorToken or a MapToken (`map-*`). */
  fg: string;
  bg: string;
  min: number;
  /** Themes the pair applies to. All themes that define both tokens when omitted. */
  themes?: readonly ThemeName[];
}

/** Resolves a colour or `map-*` token key to its value in a theme, or undefined when not defined. */
export function resolveToken(theme: ThemeName, key: string): string | undefined {
  const t = themes[theme];
  if ((MAP_TOKENS as readonly string[]).includes(key)) return t.map?.[key as MapToken];
  return (t.color as Record<string, string | undefined>)[key];
}

const SURFACES = ["bg", "surface", "surface-raised", "surface-pressed"] as const;
const NON_TEXT_SURFACES = ["bg", "surface", "surface-raised"] as const;
const NON_TEXT_TOKENS = [
  "border", "accent", "focus", ...LOAD_STATUS_COLOR_TOKENS, ...SEVERITY_COLOR_TOKENS, "no-contact",
] as const;
const DRIVER_THEMES: readonly ThemeName[] = ["driver-day", "driver-night"];

export const CONTRAST_PAIRS: readonly ContrastPair[] = [
  // Text, 4.5:1 on every surface in every theme (Req 44.4).
  ...SURFACES.flatMap((bg) => [
    { fg: "text", bg, min: 4.5 },
    { fg: "text-muted", bg, min: 4.5 },
  ]),
  // Driver text and button labels, 7:1 (Req 44.5).
  ...SURFACES.map((bg) => ({ fg: "text", bg, min: 7.0, themes: DRIVER_THEMES })),
  { fg: "on-accent", bg: "accent", min: 4.5 },
  { fg: "on-accent", bg: "accent", min: 7.0, themes: DRIVER_THEMES },
  // Non-text colours, 3:1 against bg, surface and surface-raised (Req 44.4).
  ...NON_TEXT_TOKENS.flatMap((fg) => NON_TEXT_SURFACES.map((bg) => ({ fg, bg, min: 3.0 }))),
  // Basemap (dashboard themes).
  { fg: "map-label", bg: "map-land", min: 4.5, themes: DASHBOARD_THEMES },
  { fg: "map-water-label", bg: "map-water", min: 4.5, themes: DASHBOARD_THEMES },
  { fg: "map-boundary", bg: "map-land", min: 3.0, themes: DASHBOARD_THEMES },
  // Labels, controls and attribution on an opaque plate over imagery (Req 19.3, 19.6).
  { fg: "map-label-on-imagery", bg: "map-label-plate", min: 4.5, themes: DASHBOARD_THEMES },
];

// ---------------------------------------------------------------------------
// CSS generation
// ---------------------------------------------------------------------------

const px = (v: number) => `${v}px`;
const ms = (v: number) => `${v}ms`;

function block(selector: string, decls: [string, string][], indent = ""): string {
  const body = decls.map(([k, v]) => `${indent}  ${k}: ${v};`).join("\n");
  return `${indent}${selector} {\n${body}\n${indent}}`;
}

function rootDeclarations(): [string, string][] {
  const d: [string, string][] = [];
  d.push(["--font-sans", fonts.sans], ["--font-mono", fonts.mono]);
  for (const [k, [size, line]] of Object.entries(scale.type)) {
    d.push([`--text-${k}`, px(size)], [`--text-${k}-lh`, px(line)]);
  }
  for (const [k, v] of Object.entries(scale.weight)) d.push([`--weight-${k}`, String(v)]);
  d.push(["--tracking-caps", scale.tracking.caps]);
  scale.space.forEach((v, i) => d.push([`--space-${i}`, px(v)]));
  for (const [k, v] of Object.entries(scale.radius)) d.push([`--radius-${k}`, px(v)]);
  d.push(["--radius-lamp", scale.radiusLamp]);
  for (const [k, v] of Object.entries(scale.border)) d.push([`--border-${k}`, px(v)]);
  for (const [k, v] of Object.entries(scale.elevation)) {
    d.push([`--elevation-${k}`, v === "none" ? "none" : `${v} var(--color-shadow)`]);
  }
  for (const [k, v] of Object.entries(scale.motion)) d.push([`--motion-${k}`, ms(v)]);
  d.push(["--ease-standard", scale.easing]);
  const s = scale.size;
  d.push(
    ["--size-status-button", px(s.statusButton)], ["--size-target", px(s.target)],
    ["--size-keypad-key", px(s.keypadKey)], ["--gap-target", px(s.gap)],
    ["--size-row-compact", px(s.rowCompact)], ["--size-row-max", px(s.rowMax)],
    ["--size-focus-width", px(s.focusWidth)], ["--size-focus-offset", px(s.focusOffset)],
    ["--size-dialog-width", px(s.dialogWidth)], ["--size-dialog-map-width", px(s.dialogMapWidth)],
    ["--size-picker-min-width", px(s.pickerMinWidth)], ["--size-picker-min-height", px(s.pickerMinHeight)], ["--size-stack-panel", px(s.stackPanel)], ["--size-menu-min", px(s.menuMin)],
    ["--size-select-min", px(s.selectMin)], ["--size-tooltip-max", px(s.tooltipMax)],
    ["--size-bearing-arrow", px(s.bearingArrow)],
  );
  for (const [k, v] of Object.entries(scale.icon)) d.push([`--icon-${k}`, px(v)]);
  for (const [k, v] of Object.entries(layout.wide)) d.push([`--layout-${k}`, v]);
  return d;
}

/** Generates the full contents of `tokens.css`. */
export function toCssVariables(): string {
  const parts: string[] = ["/* Generated by scripts/build-tokens.ts from src/design/tokens.ts. Do not edit. */"];
  parts.push(block(":root", rootDeclarations()));
  parts.push(
    `@media (max-width: ${layout.breakpoint - 1}px) {\n` +
      block(":root", Object.entries(layout.compact).map(([k, v]) => [`--layout-${k}`, v] as [string, string]), "  ") +
      "\n}",
  );
  for (const name of THEME_NAMES) {
    const t = themes[name];
    const d: [string, string][] = [["color-scheme", name === "driver-day" || name === "dash-light" ? "light" : "dark"]];
    for (const [k, v] of Object.entries(t.color)) {
      if (!v) continue;
      const alias = (DELIVERY_ALIASES as Record<string, string>)[k];
      d.push([`--color-${k}`, alias ? `var(--color-${alias})` : v]);
    }
    for (const [k, v] of Object.entries(t.map ?? {})) d.push([`--${k}`, v]);
    // No `:root` qualifier, so the Style Guide can scope a theme to a wrapper element (Req 50.10).
    parts.push(block(`[data-theme="${name}"]`, d));
  }
  parts.push(
    "@media (prefers-reduced-motion: reduce) {\n" +
      block(":root", [["--motion-fast", "0ms"], ["--motion-base", "0ms"], ["--motion-slow", "0ms"]], "  ") +
      "\n}",
  );
  return parts.join("\n\n") + "\n";
}
