/**
 * Calls `fn` at most once per animation frame with the latest value pushed in that frame (ghostlink-admin-maps Req 21.3:
 * the Site Pin drag updates the fields while it moves). The frame functions are injectable so tests need no browser.
 */
export interface FrameThrottle<T> {
  push(value: T): void;
  /** Drop the pending value without calling `fn`. */
  cancel(): void;
}

export interface FrameScheduler {
  request(fn: () => void): unknown;
  cancel(handle: unknown): void;
}

const browserFrames: FrameScheduler = {
  request: (fn) => requestAnimationFrame(fn),
  cancel: (h) => cancelAnimationFrame(h as number),
};

export function createFrameThrottle<T>(fn: (value: T) => void, frames: FrameScheduler = browserFrames): FrameThrottle<T> {
  let handle: unknown = null;
  let latest: { value: T } | null = null;
  const cancel = () => {
    if (handle !== null) frames.cancel(handle);
    handle = null;
    latest = null;
  };
  return {
    push(value) {
      latest = { value };
      if (handle !== null) return;
      handle = frames.request(() => {
        handle = null;
        const l = latest;
        latest = null;
        if (l) fn(l.value);
      });
    },
    cancel,
  };
}
