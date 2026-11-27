/**
 * Debounced live-region announcer for key-driven pin moves: the last text wins and is spoken after `delayMs` without
 * another call (ghostlink-admin-maps Req 21.8). Timers are injectable so tests need no real clock.
 */
export const PIN_ANNOUNCE_DELAY_MS = 500;

export interface PinTimers {
  set(fn: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

const realTimers: PinTimers = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
};

export interface PinAnnouncer {
  /** Schedule `text`, replacing any pending text. */
  push(text: string): void;
  /** Drop pending text without speaking it. */
  cancel(): void;
}

export function createPinAnnouncer(
  announce: (text: string) => void,
  delayMs: number = PIN_ANNOUNCE_DELAY_MS,
  timers: PinTimers = realTimers,
): PinAnnouncer {
  let handle: unknown = null;
  const cancel = () => {
    if (handle !== null) timers.clear(handle);
    handle = null;
  };
  return {
    push(text) {
      cancel();
      handle = timers.set(() => {
        handle = null;
        announce(text);
      }, delayMs);
    },
    cancel,
  };
}
