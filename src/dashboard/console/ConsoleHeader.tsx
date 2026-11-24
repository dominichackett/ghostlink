import { formatClockWithZone } from "../../copy/format";
import { dashboardLabels } from "../../copy/terms";
import { ConnectionIndicator } from "../../ui/ConnectionIndicator";
import { StatusLamp } from "../../ui/StatusLamp";
import { ThemeToggle } from "../../ui/ThemeToggle";
import { IconButton } from "../../ui/icons/IconButton";
import type { DashboardTheme } from "../theme-store";
import type { HeaderLamp } from "./header-status";
import styles from "./ConsoleHeader.module.css";

export interface ConsoleHeaderProps {
  nowMs: number;
  online: boolean;
  /** UTC ms of the last update received from the Sync Server. */
  lastUpdateMs: number | null;
  radio: HeaderLamp;
  txStation: HeaderLamp;
  theme: DashboardTheme;
  onThemeChange: (theme: DashboardTheme) => void;
  onOpenShortcuts: () => void;
}

/**
 * 40 px console header: title, clock with the time zone, connection, radio and Transmit Station state, theme toggle
 * and the shortcut help button (Req 46.1, 46.3, 46.11).
 */
export function ConsoleHeader({
  nowMs, online, lastUpdateMs, radio, txStation, theme, onThemeChange, onOpenShortcuts,
}: ConsoleHeaderProps) {
  return (
    <header className={styles.header}>
      <h1 className={styles.title}>{dashboardLabels.title}</h1>
      {/* The server render and the first client render differ by the current time. */}
      <time className={styles.clock} dateTime={new Date(nowMs).toISOString()} suppressHydrationWarning>
        {formatClockWithZone(nowMs)}
      </time>
      <div className={styles.status}>
        <ConnectionIndicator online={online} lastUpdateMs={lastUpdateMs} />
        <StatusLamp tone={radio.tone} label={radio.label} />
        <StatusLamp tone={txStation.tone} label={txStation.label} />
      </div>
      <div className={styles.controls}>
        <ThemeToggle
          app="dashboard"
          theme={theme}
          onThemeChange={(next) => onThemeChange(next === "dash-light" ? "dash-light" : "dash-dark")}
        />
        <IconButton icon="keyboard" label={dashboardLabels.shortcutHelp} onClick={onOpenShortcuts} />
      </div>
    </header>
  );
}
