// Logic behind the console header controls: the dispatch radio LISTEN control and the Transmit Station request
// (Req 2.1, 2.6, 6.2, 6.9, 32.8, 32.10). No React, so Node tests drive it. Everything contacts the GhostLink server
// only (same-origin relative URL).
import { dashboardLabels } from "../../copy/terms";
import type { IconId } from "../../ui/icons/registry";
import type { ReceiverError, ReceiverState } from "../radio-receiver";

/** localStorage key of the remembered LISTEN choice, per browser. */
export const RADIO_LISTEN_STORAGE_KEY = "ghostlink_dash_radio_listen";
export const TRANSMIT_STATION_PATH = "/api/transmit-station";

export type ListenStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** The part of `RadioReceiver` the control uses. */
export interface ListenReceiver {
  start(): Promise<ReceiverState>;
  retry(): Promise<ReceiverState>;
  stop(): void;
}

export function defaultListenStorage(): ListenStorage | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

/**
 * Starts and stops the dispatch radio receiver from the user's click (a browser asks for the microphone only after a
 * user gesture) and remembers the choice per browser. A later visit does not start the receiver by itself. The header
 * then offers one RESUME LISTENING prompt. The store is a `useSyncExternalStore` source.
 */
export class RadioListenController {
  private remembered: boolean;
  private readonly listeners = new Set<() => void>();

  constructor(private readonly receiver: ListenReceiver, private readonly storage: ListenStorage | null = defaultListenStorage()) {
    this.remembered = this.read();
  }

  /** True when this browser was listening the last time the dispatcher chose. */
  getSnapshot = (): boolean => this.remembered;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  /** LISTEN, RESUME LISTENING and RETRY. Call from a click handler. Remembers the choice once the microphone is open. */
  async listen(): Promise<ReceiverState> {
    const state = await this.receiver.start();
    if (state === "listening") this.set(true);
    return state;
  }

  /** STOP LISTENING. Forgets the choice. */
  stop(): void {
    this.receiver.stop();
    this.set(false);
  }

  private read(): boolean {
    try {
      return this.storage?.getItem(RADIO_LISTEN_STORAGE_KEY) === "1";
    } catch {
      return false;
    }
  }

  private set(next: boolean): void {
    try {
      if (next) this.storage?.setItem(RADIO_LISTEN_STORAGE_KEY, "1");
      else this.storage?.removeItem(RADIO_LISTEN_STORAGE_KEY);
    } catch {
      // Storage unavailable: the choice holds for this page only.
    }
    if (next === this.remembered) return;
    this.remembered = next;
    for (const l of [...this.listeners]) l();
  }
}

export type ListenAction = "listen" | "resume" | "starting" | "stop" | "retry";

export interface ListenControlView {
  action: ListenAction;
  label: string;
  icon: IconId;
  /** Permission or decoder error text, shown with the RETRY control (Req 2.6). */
  error: string | null;
  disabled: boolean;
}

/** Pure mapping from receiver state to the header control. Exactly one control shows in every state. */
export function listenControlView(state: ReceiverState, remembered: boolean, error: ReceiverError | null): ListenControlView {
  const l = dashboardLabels.listen;
  switch (state) {
    case "starting":
      return { action: "starting", label: l.starting, icon: "clock", error: null, disabled: true };
    case "listening":
      return { action: "stop", label: l.stop, icon: "x", error: null, disabled: false };
    case "denied":
    case "fault":
      return { action: "retry", label: error?.retryLabel ?? "RETRY", icon: "refresh-cw", error: error?.message ?? null, disabled: false };
    default:
      return remembered
        ? { action: "resume", label: l.resume, icon: "radio-tower", error: null, disabled: false }
        : { action: "listen", label: l.listen, icon: "radio-tower", error: null, disabled: false };
  }
}

export interface TransmitRequestDeps {
  fetch(input: string, init: { method: "PUT"; headers: Record<string, string>; body: string }): Promise<{ ok: boolean }>;
}

/**
 * Claims or releases this browser as the Transmit Station with `PUT /api/transmit-station` (Req 32.8). The server
 * answers with the new role over the sync connection, so the caller only reports failures. Never throws.
 */
export async function requestTransmitStation(deps: TransmitRequestDeps, sessionId: string | null, enabled: boolean): Promise<boolean> {
  if (!sessionId) return false;
  try {
    const res = await deps.fetch(TRANSMIT_STATION_PATH, {
      method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sessionId, enabled }),
    });
    return res.ok;
  } catch {
    return false;
  }
}
