import * as RadixToggle from "@radix-ui/react-toggle";
import { driverLabels } from "../copy/terms";
import { Icon } from "./icons/Icon";
import type { ThemeName } from "../design/tokens";
import styles from "./primitives/Toggle.module.css";

export interface ThemeToggleProps {
  /** `driver` toggles `driver-day` and `driver-night`. `dashboard` toggles `dash-dark` and `dash-light`. */
  app: "driver" | "dashboard";
  theme: ThemeName;
  onThemeChange: (theme: ThemeName) => void;
  disabled?: boolean;
}

const PAIRS = {
  driver: { base: "driver-day", alt: "driver-night", baseText: "DAY", altText: "NIGHT", baseIcon: "sun", altIcon: "moon" },
  dashboard: { base: "dash-dark", alt: "dash-light", baseText: "DARK", altText: "LIGHT", baseIcon: "moon", altIcon: "sun" },
} as const;

/**
 * Theme toggle on Radix Toggle. It shows the active mode as text and an icon. Applying and persisting
 * the theme is the caller's job (Req 41.4, 49.3; Driver App Req 45.5).
 */
export function ThemeToggle({ app, theme, onThemeChange, disabled }: ThemeToggleProps) {
  const p = PAIRS[app];
  const isAlt = theme === p.alt;
  return (
    <RadixToggle.Root
      className={styles.toggle}
      pressed={isAlt}
      onPressedChange={(next) => onThemeChange(next ? p.alt : p.base)}
      disabled={disabled}
      // The name carries the current theme, so a screen reader speaks it ("Theme: NIGHT"). It contains the visible text
      // (WCAG 2.5.3). The name already states the state, so Radix's aria-pressed is dropped to avoid "Theme: NIGHT, pressed".
      aria-label={`${driverLabels.theme}: ${isAlt ? p.altText : p.baseText}`}
      aria-pressed={undefined}
    >
      <Icon id={isAlt ? p.altIcon : p.baseIcon} size="sm" />
      <span>{isAlt ? p.altText : p.baseText}</span>
    </RadixToggle.Root>
  );
}
