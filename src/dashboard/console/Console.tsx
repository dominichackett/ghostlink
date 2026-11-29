"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { formatLocalTime } from "../../copy/format";
import { type PanelId } from "../../copy/panel-states";
import { dashboardLabels, logTabLabels } from "../../copy/terms";
import { ShortcutHelp } from "../../ui/alerts/ShortcutHelp";
import { Panel } from "../../ui/Panel";
import { PanelState } from "../../ui/PanelState";
import { Tabs } from "../../ui/primitives/Tabs";
import type { ReceiverError, ReceiverState } from "../radio-receiver";
import type { SyncClient } from "../sync-client";
import "../panels/register";
import { channelStatusStore } from "../panels/channel-status";
import { openTicketForm } from "../panels/ticket-form-command";
import { ConnectionAnnouncer } from "./ConnectionAnnouncer";
import { ConsoleHeader } from "./ConsoleHeader";
import { MicErrorStrip, micErrorShown } from "./MicErrorStrip";
import { listenControlView, requestTransmitStation } from "./header-controls";
import { radioLamp, txStationLamp, type TxStationState } from "./header-status";
import { useDashboardTheme, useLayoutProfile, useNow, useSyncState } from "./hooks";
import {
  DEFAULT_LOG_TAB, inventoryVolumesMode, LOG_TABS, PANEL_PLACEMENT, shellRows, SKIP_TARGETS, type LogTab,
} from "./layout";
import { domShortcutActions, useConsoleShortcuts } from "./shortcuts";
import {
  componentStatus, consoleSlots, logSlotKey, placeholderState, placeholderStatus, type PanelSlotProps, type SlotLookup,
} from "./slots";
import styles from "./Console.module.css";

export interface ConsoleProps {
  /** Sync client. The console creates one and starts it when none is given. */
  client?: SyncClient;
  /** Where the panel components are registered. Defaults to the shared registry of `slots.ts`. */
  slots?: SlotLookup;
  /** State of the radio receiver module. */
  radio?: ReceiverState;
  /** Busy state of the dispatch radio from the Channel Activity Detector. */
  radioBusy?: boolean;
  /** Role toward the Transmit Station. Without it the console reads it from the Sync client (`station` messages). */
  txStation?: TxStationState;
  /** Microphone or decoder error of the receiver, shown with RETRY (Req 2.6). */
  radioError?: ReceiverError | null;
  /** The dispatcher chose LISTEN on an earlier visit: the header offers RESUME LISTENING. */
  radioRemembered?: boolean;
  /** LISTEN, RESUME LISTENING and RETRY, called from the click. Without it the header has no LISTEN control. */
  onRadioListen?: () => void;
  onRadioStop?: () => void;
}

/** Panels whose component renders its own `Panel`. The logs panel is built by the shell. */
type SlottedPanel = Exclude<PanelId, "logs">;

type SlotContext = Omit<PanelSlotProps, "panel" | "tab" | "status" | "lastUpdateMs">;

/**
 * Dispatch console shell (Req 46.1, 46.2, 46.3, 46.5, 46.9, 46.10, 46.11, 49.1, 49.2, 49.3, 49.7). It owns the header, the
 * panel grid, the footer, the theme and the Sync client. Panel components come from the slot registry. A slot
 * without a component shows its `Panel` as a loading placeholder. The grid cells are in reading order, so Tab
 * visits the header, alerts, fleet, tickets, map, inventory and logs.
 */
export function Console({
  client: externalClient, slots = consoleSlots, radio = "off", radioBusy = false, txStation: txOverride,
  radioError = null, radioRemembered = false, onRadioListen, onRadioStop,
}: ConsoleProps) {
  const { client, snapshot } = useSyncState(externalClient);
  const syncedStation = useSyncExternalStore(client.subscribeStation, client.getStationRole, () => "none" as const);
  const txStation: TxStationState = txOverride ?? syncedStation;
  const profile = useLayoutProfile();
  const nowMs = useNow();
  const [theme, setTheme] = useDashboardTheme();
  const [helpOpen, setHelpOpen] = useState(false);
  // The help is a modal dialog with no trigger of its own, so focus goes back to whatever opened it: the header button
  // or the control that had focus when `?` was pressed (Req 49.2, WCAG 2.4.3).
  const helpReturn = useRef<HTMLElement | null>(null);
  const openHelp = (opener?: HTMLElement | null) => {
    const active = document.activeElement;
    helpReturn.current = opener ?? (active instanceof HTMLElement && active !== document.body ? active : null);
    setHelpOpen(true);
  };
  // One handler for every console shortcut. `D` goes through the same setter as the header toggle (Req 46.8, 49.2).
  useConsoleShortcuts(domShortcutActions({
    newTicket: () => { openTicketForm(); },
    toggleTheme: () => setTheme(theme === "dash-light" ? "dash-dark" : "dash-light"),
    openHelp: () => openHelp(),
  }));
  // The channel display reads the radio and Transmit Station state from this store (Req 32.10).
  useEffect(() => { channelStatusStore.set({ radio, txStation, radioBusy }); }, [radio, txStation, radioBusy]);
  const online = snapshot.connection === "online";
  const ctx: SlotContext = { client, snapshot, offline: !online, nowMs };

  const listenView = listenControlView(radio, radioRemembered, radioError);
  const stripShown = !!onRadioListen && micErrorShown(listenView);

  const slot = (panel: SlottedPanel) => <PanelSlot panel={panel} ctx={ctx} slots={slots} />;
  const Counters = slots.get("counters");

  return (
    <div className={styles.shell} data-profile={profile} data-rows={shellRows(stripShown).join(" ")}>
      <nav className={styles["skip-links"]} aria-label="Skip links">
        <a className={styles.skip} href={`#${SKIP_TARGETS.alerts}`}>{dashboardLabels.skipToAlerts}</a>
        <a className={styles.skip} href={`#${SKIP_TARGETS.fleet}`}>{dashboardLabels.skipToFleet}</a>
      </nav>
      <ConsoleHeader
        nowMs={nowMs}
        online={online}
        lastUpdateMs={snapshot.lastUpdateAnyMs}
        radio={radioLamp(radio, radioBusy)}
        txStation={txStationLamp(txStation)}
        txRole={txStation}
        transmitAvailable={online && client.sessionId !== null}
        onTransmitRequest={(enabled) => requestTransmitStation({ fetch: (url, init) => fetch(url, init) }, client.sessionId, enabled)}
        listen={onRadioListen && onRadioStop
          ? { view: listenView, onListen: onRadioListen, onStop: onRadioStop }
          : undefined}
        theme={theme}
        onThemeChange={setTheme}
        onOpenShortcuts={openHelp}
      />
      <ConnectionAnnouncer online={online} />
      {stripShown && onRadioListen ? <MicErrorStrip view={listenView} onRetry={onRadioListen} /> : null}
      <main className={styles.grid} aria-label={dashboardLabels.consoleMain}>
        <Cell panel="alerts" id={SKIP_TARGETS.alerts}>{slot("alerts")}</Cell>
        <Cell panel="fleet" id={SKIP_TARGETS.fleet}>{slot("fleet")}</Cell>
        <Cell panel="tickets">{slot("tickets")}</Cell>
        <Cell panel="map">{slot("map")}</Cell>
        <InventoryVolumes mode={inventoryVolumesMode(profile)} slot={slot} />
        <Cell panel="logs"><LogsPanel ctx={ctx} slots={slots} /></Cell>
      </main>
      <footer className={styles.footer}>
        <div className={styles.counters}>{Counters ? <Counters client={client} snapshot={snapshot} offline={!online} nowMs={nowMs} /> : null}</div>
        <span className={styles.sync}>
          {dashboardLabels.lastSync} {snapshot.lastUpdateAnyMs === null ? "--:--:--" : formatLocalTime(snapshot.lastUpdateAnyMs)}
        </span>
      </footer>
      <ShortcutHelp open={helpOpen} onOpenChange={setHelpOpen} returnFocusTo={helpReturn} />
    </div>
  );
}

interface CellProps {
  panel: PanelId;
  /** Skip link target. The cell takes focus without joining the tab order. */
  id?: string;
  children: ReactNode;
}

/** Grid cell of one panel. `data-panel` names it for tests and the shortcut handler. */
function Cell({ panel, id, children }: CellProps) {
  const { column, row } = PANEL_PLACEMENT[panel];
  return (
    <div className={styles.cell} id={id} tabIndex={-1} data-panel={panel} data-column={column} data-row={row}>
      {children}
    </div>
  );
}

function PanelSlot({ panel, ctx, slots }: { panel: SlottedPanel; ctx: SlotContext; slots: SlotLookup }) {
  const load = ctx.snapshot.load[panel];
  const lastUpdateMs = ctx.snapshot.lastUpdateMs[panel];
  const Component = slots.get(panel);
  if (Component) {
    return <Component {...ctx} panel={panel} status={componentStatus(load)} lastUpdateMs={lastUpdateMs} />;
  }
  return <Panel panel={panel} status={placeholderStatus(load)} offline={ctx.offline} lastUpdateMs={lastUpdateMs} />;
}

interface InventoryVolumesProps {
  mode: "split" | "tabs";
  slot: (panel: SlottedPanel) => ReactNode;
}

/** Inventory and volumes: side by side in the wide profile, tabs in the compact profile (Req 46.2). */
function InventoryVolumes({ mode, slot }: InventoryVolumesProps) {
  const [active, setActive] = useState<"inventory" | "volumes">("inventory");
  const { column, row } = PANEL_PLACEMENT.inventory;
  if (mode === "tabs") {
    const inner = (panel: "inventory" | "volumes") => (
      <div className={styles.fill} data-panel={panel} data-column={column} data-row={row}>{slot(panel)}</div>
    );
    return (
      <div className={styles.cell} data-column={column} data-row={row} data-group="inventory-volumes">
        <div className={styles.tabbed}>
          <Tabs
            label={dashboardLabels.inventoryVolumesTabs}
            value={active}
            onValueChange={(id) => setActive(id === "volumes" ? "volumes" : "inventory")}
            tabs={[
              { id: "inventory", label: "INVENTORY", content: inner("inventory") },
              { id: "volumes", label: "VOLUMES", content: inner("volumes") },
            ]}
          />
        </div>
      </div>
    );
  }
  return (
    <div className={styles.cell} data-column={column} data-row={row} data-group="inventory-volumes" data-mode="split">
      <div className={styles.fill} data-panel="inventory">{slot("inventory")}</div>
      <div className={styles.fill} data-panel="volumes">{slot("volumes")}</div>
    </div>
  );
}

/**
 * Logs panel with its five tabs. The shell owns the `Panel`, whose title follows the active tab. A tab without a
 * registered component shows a loading placeholder named for the tab (Req 46.9, 46.10).
 */
function LogsPanel({ ctx, slots }: { ctx: SlotContext; slots: SlotLookup }) {
  const [tab, setTab] = useState<LogTab>(DEFAULT_LOG_TAB);
  const load = ctx.snapshot.load.logs;
  const lastUpdateMs = ctx.snapshot.lastUpdateMs.logs;
  const tabs = LOG_TABS.map((id) => {
    const Component = slots.get(logSlotKey(id));
    return {
      id,
      label: logTabLabels[id],
      content: Component
        ? <Component {...ctx} panel="logs" tab={id} status={componentStatus(load)} lastUpdateMs={lastUpdateMs} />
        : <PanelState panel="logs" tab={id} state={placeholderState(load, ctx.offline)} lastUpdateMs={lastUpdateMs} />,
    };
  });
  // The tabs render the designed states inside their content, so the panel does not repeat the offline line.
  return (
    <Panel panel="logs" tab={tab} status="ready" offline={ctx.offline} offlineLine={false} lastUpdateMs={lastUpdateMs}>
      <div className={styles.tabbed}>
        <Tabs
          label={dashboardLabels.logsTabs}
          value={tab}
          onValueChange={(id) => setTab(LOG_TABS.find((t) => t === id) ?? DEFAULT_LOG_TAB)}
          tabs={tabs}
        />
      </div>
    </Panel>
  );
}
