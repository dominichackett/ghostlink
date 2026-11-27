import { formatClockWithZone } from "../../copy/format";
import { dashboardLabels, settingsLabels } from "../../copy/terms";
import { ConnectionIndicator } from "../../ui/ConnectionIndicator";
import { StatusLamp } from "../../ui/StatusLamp";
import { ThemeToggle } from "../../ui/ThemeToggle";
import { IconButton } from "../../ui/icons/IconButton";
import { IconLink } from "../../ui/icons/IconLink";
import type { DashboardTheme } from "../theme-store";
import type { ListenControlView } from "./header-controls";
import type { HeaderLamp, TxStationState } from "./header-status";
import { RadioListenButton } from "./RadioListenButton";
import { TransmitStationToggle } from "./TransmitStationToggle";
import { SETTINGS_PATH } from "./shortcuts";
import styles from "./ConsoleHeader.module.css";

export interface ConsoleHeaderProps {
  nowMs: number;
  online: boolean;
  /** UTC ms of the last update received from the Sync Server. */
  lastUpdateMs: number | null;
  radio: HeaderLamp;
  txStation: HeaderLamp;
  /** Role toward the Transmit Station, for the toggle. */
  txRole: TxStationState;
  /** Transmit Station request. Without it the toggle is not shown. */
  onTransmitRequest?: (enabled: boolean) => Promise<boolean>;
  /** False while there is no sync session to claim the station with. */
  transmitAvailable?: boolean;
  /** Dispatch radio LISTEN control. Without it the control is not shown. */
  listen?: { view: ListenControlView; onListen: () => void; onStop: () => void };
  theme: DashboardTheme;
  onThemeChange: (theme: DashboardTheme) => void;
  /** Receives the button, so focus can return to it when the help closes. */
  onOpenShortcuts: (opener: HTMLElement) => void;
}

/**
 * 40 px console header: title, clock with the time zone, connection, radio and Transmit Station state, the LISTEN and
 * TRANSMIT controls, theme toggle and the shortcut help button (Req 2.6, 32.8, 46.1, 46.3, 46.11).
 */
export function ConsoleHeader({
  nowMs, online, lastUpdateMs, radio, txStation, txRole, onTransmitRequest, transmitAvailable = true, listen,
  theme, onThemeChange, onOpenShortcuts,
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
        {listen ? <RadioListenButton view={listen.view} onListen={listen.onListen} onStop={listen.onStop} /> : null}
        {onTransmitRequest ? (
          <TransmitStationToggle role={txRole} available={transmitAvailable} onRequest={onTransmitRequest} />
        ) : null}
        <ThemeToggle
          app="dashboard"
          theme={theme}
          onThemeChange={(next) => onThemeChange(next === "dash-light" ? "dash-light" : "dash-dark")}
        />
        {/* `,` opens it too (shortcut `open-settings`, which the single-key switch turns off) (Req 10.1). */}
        <IconLink href={SETTINGS_PATH} icon="settings" label={settingsLabels.openSettings} aria-keyshortcuts="," />
        <IconButton icon="keyboard" label={dashboardLabels.shortcutHelp} onClick={(e) => onOpenShortcuts(e.currentTarget)} />
      </div>
    </header>
  );
}
