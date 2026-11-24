"use client";
// Ghost-tap guard for screens opened by a status button (tasks 18.2 and 18.5; Req 45.1).
//
// A status button activates on `pointerup` and the new screen replaces Main at once. The browser then sends the
// `mousedown` and `click` of the same touch to whatever is now under the finger, for example a keypad key: a stray
// digit and focus on the wrong control. Those events have no `pointerdown` on the new screen before them, so a pointer
// `mousedown` or `click` without one is ignored. Keyboard activation (`detail` 0) and every real tap on the screen
// (pointerdown, then click) pass.
//
// Use it on the screen root, for example Pour Entry (task 18.5):
//   const guard = useGhostTapGuard();
//   return <main {...guard}>...</main>;

import { useRef, type MouseEvent } from "react";

export interface GhostTapGuardProps {
  onPointerDownCapture: () => void;
  onMouseDownCapture: (e: MouseEvent<HTMLElement>) => void;
  onClickCapture: (e: MouseEvent<HTMLElement>) => void;
}

/** Props to spread on the root element of a screen that a status button opens. */
export function useGhostTapGuard(): GhostTapGuardProps {
  const pointerSeen = useRef(false);
  return {
    onPointerDownCapture: () => {
      pointerSeen.current = true;
    },
    // The ghost mousedown would also move focus to the control under the finger.
    onMouseDownCapture: (e) => {
      if (e.detail > 0 && !pointerSeen.current) e.preventDefault();
    },
    onClickCapture: (e) => {
      const ghost = e.detail > 0 && !pointerSeen.current;
      pointerSeen.current = false;
      if (ghost) {
        e.preventDefault();
        e.stopPropagation();
      }
    },
  };
}
