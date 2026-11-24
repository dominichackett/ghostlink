// What a panel component shows, from its load status, the connection and whether it has data (Req 46.9, 46.10, 46.11).
// Same precedence as `Panel`: offline over error over loading, and `empty` only for a loaded panel with nothing to list.
import type { PanelStateKind } from "../../copy/panel-states";
import type { PanelStatus } from "../../ui/Panel";

/** `PanelSlotProps.status`. The shell passes `loading`, `error` or `ready`. */
export type SlotStatus = PanelStatus;

/** Status for `Panel`: a loaded panel with no data is `empty`. `Panel` turns any non-ready status into `offline` while offline. */
export function panelStatusFor(status: SlotStatus, hasData: boolean): PanelStatus {
  return status === "ready" && !hasData ? "empty" : status;
}

export interface TabView {
  /** The designed state to render instead of data, or null when data is shown. */
  state: PanelStateKind | null;
  /** True when data is shown and the connection is lost, so the offline line goes above it. */
  offlineLine: boolean;
}

/** View of a logs tab, which renders its own states because the shell owns the logs `Panel` (Req 46.9, 46.11). */
export function tabViewFor(status: SlotStatus, offline: boolean, hasData: boolean): TabView {
  const s = panelStatusFor(status, hasData);
  if (s === "ready") return { state: null, offlineLine: offline };
  return { state: offline ? "offline" : s, offlineLine: false };
}
