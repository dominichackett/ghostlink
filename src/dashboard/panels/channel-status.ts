// Radio and Transmit Station state that the channel display reads (Req 32.10, 32.21; design.md ChannelDisplay).
// The console shell and the radio modules write it, the panels read it. Plain TypeScript with a subscribe function, so
// Node tests drive it and React reads it with `useSyncExternalStore`.
import { useSyncExternalStore } from "react";
import type { TxStationState } from "../console/header-status";
import type { ReceiverState } from "../radio-receiver";

export interface ChannelStatus {
  radio: ReceiverState;
  txStation: TxStationState;
  /** Channel Activity Detector of the dispatch radio: true while the channel is busy. */
  radioBusy: boolean;
}

export type RadioBusyState = "busy" | "clear" | "off";

/** The detector only runs while the receiver listens. Otherwise the busy state is unknown and shown as `off`. */
export function radioBusyState(s: Pick<ChannelStatus, "radio" | "radioBusy">): RadioBusyState {
  if (s.radio !== "listening") return "off";
  return s.radioBusy ? "busy" : "clear";
}

export const INITIAL_CHANNEL_STATUS: ChannelStatus = { radio: "off", txStation: "none", radioBusy: false };

export class ChannelStatusStore {
  private value: ChannelStatus = INITIAL_CHANNEL_STATUS;
  private readonly listeners = new Set<() => void>();

  getSnapshot = (): ChannelStatus => this.value;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  /** Merges a change. Listeners run only when a field changed. */
  set(patch: Partial<ChannelStatus>): void {
    const next = { ...this.value, ...patch };
    if (next.radio === this.value.radio && next.txStation === this.value.txStation && next.radioBusy === this.value.radioBusy) return;
    this.value = next;
    for (const l of [...this.listeners]) l();
  }
}

/** The store of the console. */
export const channelStatusStore = new ChannelStatusStore();

export function useChannelStatus(store: ChannelStatusStore = channelStatusStore): ChannelStatus {
  return useSyncExternalStore(store.subscribe, store.getSnapshot, () => INITIAL_CHANNEL_STATUS);
}
