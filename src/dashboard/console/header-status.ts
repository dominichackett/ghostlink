// Radio and Transmit Station state of the console header (Req 46.1). Pure mapping from state to text and lamp tone.
import { dashboardLabels } from "../../copy/terms";
import type { LampTone } from "../../ui/StatusLamp";
import type { ReceiverState } from "../radio-receiver";

export type TxStationState = "none" | "this-browser" | "other-browser";

export interface HeaderLamp {
  label: string;
  tone: LampTone;
}

const RADIO: Record<ReceiverState, HeaderLamp> = {
  off: { label: dashboardLabels.radio.off, tone: "off" },
  starting: { label: dashboardLabels.radio.starting, tone: "info" },
  listening: { label: dashboardLabels.radio.listening, tone: "ok" },
  denied: { label: dashboardLabels.radio.denied, tone: "bad" },
  fault: { label: dashboardLabels.radio.fault, tone: "bad" },
};

const TX: Record<TxStationState, HeaderLamp> = {
  none: { label: dashboardLabels.txStation.none, tone: "warn" },
  "this-browser": { label: dashboardLabels.txStation.thisBrowser, tone: "ok" },
  "other-browser": { label: dashboardLabels.txStation.otherBrowser, tone: "info" },
};

export function radioLamp(state: ReceiverState): HeaderLamp {
  return RADIO[state];
}

export function txStationLamp(state: TxStationState): HeaderLamp {
  return TX[state];
}
