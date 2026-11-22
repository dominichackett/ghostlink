import { connectionText } from "../copy/panel-states";
import { StatusLamp } from "./StatusLamp";

export interface ConnectionIndicatorProps {
  online: boolean;
  /** UTC ms of the last update received from the Sync Server. */
  lastUpdateMs?: number | null;
  className?: string;
}

/** `ONLINE` or `OFFLINE` with the time of the last update, in the dashboard header (Req 46.11). */
export function ConnectionIndicator({ online, lastUpdateMs, className }: ConnectionIndicatorProps) {
  return <StatusLamp tone={online ? "ok" : "off"} label={connectionText(online, lastUpdateMs)} className={className} />;
}
