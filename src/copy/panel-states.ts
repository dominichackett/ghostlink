// Panel state messages of design.md "Panel states" (Req 46.9, 46.10, 46.11, 49.2).
// Each message names the panel and the condition, and gives a next action where one exists.
import { formatLocalTime } from "./format";
import { logTabLabels } from "./terms";

export type PanelId = "map" | "fleet" | "alerts" | "tickets" | "inventory" | "volumes" | "logs";
export type PanelStateKind = "empty" | "loading" | "error" | "offline";
export const PANEL_STATE_KINDS: readonly PanelStateKind[] = ["empty", "loading", "error", "offline"];

export interface PanelMessageOptions {
  /** UTC milliseconds of the last update the panel received. Used by the offline message. */
  lastUpdateMs?: number | null;
  /** Seconds until the next automatic retry, used by the error message of panels that retry. */
  retrySeconds?: number;
  /** Name of the Logs tab, for example `FRAMES`. Only used by the `logs` panel. */
  tab?: string;
}

interface PanelCopy {
  name: string;
  empty: string;
  loading: string;
  /** `{retry}` is replaced by `Retry in N s.` */
  error: string;
  /** Noun after `Showing`, for example `data`. */
  shown: string;
  /** Offline text when the panel has no data to keep showing. */
  offlineNoData?: string;
}

export const PANEL_STATE_COPY: Record<PanelId, PanelCopy> = {
  map: {
    name: "MAP",
    empty: "no truck has reported a position. Positions appear after the first beacon.",
    loading: "loading the basemap and truck positions.",
    error:
      "the map style or tiles failed to load. Reload the page; check /tiles/trinidad.pmtiles on the server.",
    shown: "positions",
  },
  fleet: {
    name: "FLEET",
    empty: "no call signs are provisioned. Add call signs to the System Configuration.",
    loading: "loading the fleet list.",
    error: "the fleet list could not be read. {retry}",
    shown: "data",
  },
  alerts: {
    name: "ALERTS",
    empty: "no active alerts.",
    loading: "loading the alert list.",
    error: "the alert list could not be read. Check the server. Alerts are not being shown.",
    shown: "data",
    offlineNoData: "no connection to the server. New alerts will not appear until the connection returns.",
  },
  tickets: {
    name: "TICKETS",
    empty: "no open tickets. Press N to create one.",
    loading: "loading the ticket list.",
    error: "the ticket list could not be read. {retry}",
    shown: "data",
  },
  inventory: {
    name: "INVENTORY",
    empty: "no haul has been recorded today.",
    loading: "loading inventory levels.",
    error: "levels could not be read. {retry}",
    shown: "levels",
  },
  volumes: {
    name: "VOLUMES",
    empty: "no pour has been completed today.",
    loading: "loading the daily summary.",
    error: "the daily summary could not be read. {retry}",
    shown: "data",
  },
  logs: {
    name: "LOGS",
    empty: "no entry has been received in this session.",
    loading: "loading the log.",
    error: "the log could not be read. {retry}",
    shown: "data",
  },
};

const DEFAULT_RETRY_SECONDS = 5;

/** Empty text of a logs tab whose name does not read as `no <tab> has been received` (task 20.9). */
const TAB_EMPTY: Readonly<Record<string, string>> = {
  RETURNED: "no load of concrete has been returned to a plant in this session.",
  TONNAGE: "no haul has been recorded in this session.",
};

/** Region name in caps, for example `FLEET`. A Logs tab replaces `LOGS` (for example `FRAMES`, or `HAULS` for the tab id `TONNAGE`). */
export function panelName(panel: PanelId, tab?: string): string {
  if (panel !== "logs" || !tab) return PANEL_STATE_COPY[panel].name;
  return (logTabLabels as Readonly<Record<string, string>>)[tab] ?? tab.toUpperCase();
}

/** Full message for a panel state, for example `FLEET: no call signs are provisioned. ...`. */
export function panelStateMessage(panel: PanelId, state: PanelStateKind, opts: PanelMessageOptions = {}): string {
  const c = PANEL_STATE_COPY[panel];
  const name = panelName(panel, opts.tab);
  switch (state) {
    case "empty":
      if (panel === "logs" && opts.tab && TAB_EMPTY[opts.tab]) return `${name}: ${TAB_EMPTY[opts.tab]}`;
      return panel === "logs" && opts.tab
        ? `${name}: no ${opts.tab.toLowerCase().replace(/s$/, "")} has been received in this session.`
        : `${name}: ${c.empty}`;
    case "loading":
      return `${name}: ${c.loading}`;
    case "error":
      return `${name}: ${c.error.replace("{retry}", `Retry in ${opts.retrySeconds ?? DEFAULT_RETRY_SECONDS} s.`)}`;
    case "offline": {
      if (opts.lastUpdateMs == null) {
        return `${name}: ${c.offlineNoData ?? "no connection to the server. No data has been received yet."}`;
      }
      if (c.offlineNoData) return `${name}: ${c.offlineNoData}`;
      return `${name}: no connection to the server. Showing ${c.shown} from ${formatLocalTime(opts.lastUpdateMs)}.`;
    }
  }
}

/** Header text for the last update time, or `NO UPDATE` before the first one (Req 46.11). */
export function lastUpdateText(lastUpdateMs: number | null | undefined, offline: boolean): string {
  const label = offline ? "LAST UPDATE" : "UPDATED";
  return lastUpdateMs == null ? `${label} --:--:--` : `${label} ${formatLocalTime(lastUpdateMs)}`;
}

export const CONNECTION_LABELS = { online: "ONLINE", offline: "OFFLINE" } as const;

/** `ONLINE 14:32:07` or `OFFLINE since 14:32:07` for the dashboard header (Req 46.11). */
export function connectionText(online: boolean, lastUpdateMs: number | null | undefined): string {
  const label = online ? CONNECTION_LABELS.online : CONNECTION_LABELS.offline;
  if (lastUpdateMs == null) return label;
  return `${label} ${online ? "updated" : "last update"} ${formatLocalTime(lastUpdateMs)}`;
}
