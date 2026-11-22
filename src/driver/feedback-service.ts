// Driver App tap feedback: pressed state, confirmation line, haptic pulse (Req 45.10, 45.11, 45.12).
// Framework-agnostic: UI components subscribe and render the snapshot. All side effects are injected.

import { formatLocalTime } from "../copy/format";

export const VIBRATION_STORAGE_KEY = "ghostlink_vibration";
export const CONFIRMATION_MS = 5000;
export const VIBRATION_PULSE_MS = 50;

export type TransportLabel = "INTERNET" | "VHF";

export interface Confirmation {
  statusLabel: string;
  transport: TransportLabel;
  /** Text for the `aria-live="polite"` region, e.g. `SENT: LOADED / VHF`. */
  text: string;
  sentAtMs: number;
  /** Local `HH:mm:ss` time of the send. */
  sentAtLocal: string;
}

export interface FeedbackSnapshot {
  /** Key of the control currently held down, or null. */
  pressedKey: string | null;
  confirmation: Confirmation | null;
  /** Time of the last send, shown when the confirmation expires. */
  lastSentAtMs: number | null;
}

export interface FeedbackDeps {
  /** Default from `ui.driverVibrationDefault`. */
  vibrationDefault: boolean;
  storage?: Pick<Storage, "getItem" | "setItem"> | null;
  vibrate?: ((pattern: number) => boolean) | null;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  now?: () => number;
}

export class FeedbackService {
  private state: FeedbackSnapshot = { pressedKey: null, confirmation: null, lastSentAtMs: null };
  private listeners = new Set<() => void>();
  private timer: unknown = null;
  private readonly storage: FeedbackDeps["storage"];
  private readonly vibrateFn: FeedbackDeps["vibrate"];
  private readonly setTimer: NonNullable<FeedbackDeps["setTimer"]>;
  private readonly clearTimer: NonNullable<FeedbackDeps["clearTimer"]>;
  private readonly now: () => number;
  private readonly vibrationDefault: boolean;

  constructor(deps: FeedbackDeps) {
    this.vibrationDefault = deps.vibrationDefault;
    this.storage = deps.storage !== undefined ? deps.storage : safeLocalStorage();
    this.vibrateFn =
      deps.vibrate !== undefined
        ? deps.vibrate
        : typeof navigator !== "undefined" && typeof navigator.vibrate === "function"
          ? (p) => navigator.vibrate(p)
          : null;
    this.setTimer = deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearTimer = deps.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
    this.now = deps.now ?? Date.now;
  }

  /** Snapshot for `useSyncExternalStore`. The object is replaced on every change. */
  getSnapshot = (): FeedbackSnapshot => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /**
   * Call synchronously from the `pointerdown` handler. Listeners run before it returns,
   * so the pressed state is rendered in the same frame as the event (Req 45.10).
   */
  pointerDown(key: string): void {
    this.update({ pressedKey: key });
  }

  /** `pointerup`, `pointercancel` or a slide off the button. */
  pointerEnd(): void {
    if (this.state.pressedKey !== null) this.update({ pressedKey: null });
  }

  /**
   * Call when a frame is handed to the Transport Selector. Shows the confirmation for 5 s
   * and fires one haptic pulse when enabled (Req 45.11, 45.12).
   */
  confirmSent(statusLabel: string, transport: TransportLabel): void {
    const sentAtMs = this.now();
    const confirmation: Confirmation = {
      statusLabel,
      transport,
      text: `SENT: ${statusLabel.toUpperCase()} / ${transport}`,
      sentAtMs,
      sentAtLocal: formatLocalTime(sentAtMs),
    };
    if (this.timer !== null) this.clearTimer(this.timer);
    this.timer = this.setTimer(() => {
      this.timer = null;
      this.update({ confirmation: null });
    }, CONFIRMATION_MS);
    this.update({ confirmation, lastSentAtMs: sentAtMs, pressedKey: null });
    if (this.vibrationEnabled && this.vibrateFn) this.vibrateFn(VIBRATION_PULSE_MS);
  }

  /** Vibration switch value for the menu sheet. Anything but a stored `off` counts as on. */
  get vibrationEnabled(): boolean {
    let stored: string | null = null;
    try {
      stored = this.storage?.getItem(VIBRATION_STORAGE_KEY) ?? null;
    } catch {
      stored = null;
    }
    if (stored === "off") return false;
    if (stored === "on") return true;
    return this.vibrationDefault;
  }

  setVibrationEnabled(enabled: boolean): void {
    try {
      this.storage?.setItem(VIBRATION_STORAGE_KEY, enabled ? "on" : "off");
    } catch {
      // Storage unavailable: the setting stays at its default.
    }
    this.notify();
  }

  dispose(): void {
    if (this.timer !== null) this.clearTimer(this.timer);
    this.timer = null;
    this.listeners.clear();
  }

  private update(patch: Partial<FeedbackSnapshot>): void {
    this.state = { ...this.state, ...patch };
    this.notify();
  }

  private notify(): void {
    for (const l of [...this.listeners]) l();
  }
}

function safeLocalStorage(): Storage | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}
