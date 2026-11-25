"use client";
// Ghost-tap guard for screens opened by a status button (tasks 18.2 and 18.5; Req 45.1, 49.1).
//
// A status button activates on `pointerup` and the new screen replaces Main at once. The browser then sends the
// `mousedown` and `click` of the same touch to whatever is now under the finger, for example a keypad key: a stray
// digit and focus on the wrong control. Those events have no `pointerdown` on the new screen before them. A pointer
// `mousedown` without one marks a ghost, and the `click` after it is dropped. A `click` with no `mousedown` before it
// (keyboard activation, and the double-tap of VoiceOver and TalkBack, which may carry `detail` 1) is not a ghost and
// passes, as does every real tap on the screen (pointerdown, then click). See `press-gate.ts`.
//
// Use it on the screen root, for example Pour Entry (task 18.5):
//   const guard = useGhostTapGuard();
//   return <main {...guard}>...</main>;

import { useRef, type MouseEvent } from "react";
import { createGhostTracker } from "../../ui/press-gate";

export interface GhostTapGuardProps {
  onPointerDownCapture: () => void;
  onMouseDownCapture: (e: MouseEvent<HTMLElement>) => void;
  onClickCapture: (e: MouseEvent<HTMLElement>) => void;
}

/** Props to spread on the root element of a screen that a status button opens. */
export function useGhostTapGuard(): GhostTapGuardProps {
  const tracker = useRef<ReturnType<typeof createGhostTracker> | null>(null);
  if (tracker.current === null) tracker.current = createGhostTracker();
  const t = tracker.current;
  return {
    onPointerDownCapture: () => t.pointerDown(),
    // The ghost mousedown would also move focus to the control under the finger.
    onMouseDownCapture: (e) => {
      if (t.mouseDown(e.detail)) e.preventDefault();
    },
    onClickCapture: (e) => {
      if (t.click(e.detail)) {
        e.preventDefault();
        e.stopPropagation();
      }
    },
  };
}
