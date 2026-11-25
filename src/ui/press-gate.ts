// Activation logic of the Driver status button (Req 45.1, 45.9, 45.10, 49.1). Plain functions, so every input path is
// testable in Node.
//
// Why the button activates on `pointerup` and not on `click`: a status press must show at once and must not send twice.
// The touch that activates a button is followed by an echo `click` (and a ghost `mousedown`/`click` on whatever is under
// the finger once the screen has changed), and a finger that slides off must cancel the tap. The old handler cancelled
// every `click`, which also cancelled the one input that has no pointer events: the double-tap of VoiceOver and TalkBack,
// and any other assistive technology (AT) that calls `click()`.
//
// The rule now: a `click` is the activation unless a pointer sequence on this button has just decided the outcome.
//   - touch or mouse: activates on pointer-up inside the button, and the echo `click` that follows is swallowed once;
//   - slide-off (pointer-up outside): no activation, and the `click` the browser may still send is swallowed once;
//   - keyboard: Enter and Space produce `click` with no pointer sequence, and activate once;
//   - AT click: `click` with no pointer sequence, or with synthetic pointer events outside the button, activates once.

/** A `click` that arrives this soon after a pointer-up of the same sequence is its echo. */
export const CLICK_ECHO_MS = 1000;

export interface PointerInfo {
  /** The pointer position is inside the button's bounding box. */
  inside: boolean;
  /** `event.timeStamp` in ms. */
  time: number;
}

export interface PressGate {
  /** Pointer pressed. Returns true when the press shows the pressed state (a real press inside the button). */
  pointerDown(i: PointerInfo): boolean;
  /** Pointer released. Returns true when the release activates the button. */
  pointerUp(i: PointerInfo): boolean;
  pointerCancel(): void;
  /** `click` (pointer, keyboard or AT). Returns true when it activates the button. */
  click(i: { time: number }): boolean;
  /** True between a counted pointer-down and its pointer-up or cancel. */
  readonly pressed: boolean;
}

export function createPressGate(): PressGate {
  let down = false;
  // Time of the pointer-up whose echo click is still to come.
  let echoFrom: number | null = null;
  return {
    get pressed() {
      return down;
    },
    pointerDown({ inside }) {
      // Synthetic pointer events from AT carry no position inside the button. They are not a press: the click decides.
      if (!inside) return false;
      down = true;
      echoFrom = null;
      return true;
    },
    pointerUp({ inside, time }) {
      if (!down) return false;
      down = false;
      echoFrom = time;
      return inside;
    },
    pointerCancel() {
      down = false;
      echoFrom = null;
    },
    click({ time }) {
      if (echoFrom !== null) {
        const echo = time - echoFrom < CLICK_ECHO_MS;
        echoFrom = null;
        if (echo) return false;
      }
      // A click while a pointer is still down (no pointer-up yet) is not an activation of a press in progress.
      return !down;
    },
  };
}

/**
 * Ghost-tap tracker for a control or a screen root (Req 45.1). A tap that opens or closes a screen is followed by a
 * `mousedown` and `click` on whatever is under the finger, and no `pointerdown` came before them. That `mousedown` is
 * the mark of a ghost: the `click` after it is ignored. A bare `click` (keyboard, assistive technology) has neither
 * a `pointerdown` nor a `mousedown`, and passes.
 */
export interface GhostTracker {
  pointerDown(): void;
  /** Returns true when the `mousedown` is a ghost and its default (focus) is to be prevented. */
  mouseDown(detail: number): boolean;
  /** Returns true when the `click` is a ghost and is to be dropped. */
  click(detail: number): boolean;
}

export function createGhostTracker(): GhostTracker {
  let pointerSeen = false;
  let ghostDown = false;
  return {
    pointerDown() {
      pointerSeen = true;
      ghostDown = false;
    },
    mouseDown(detail) {
      const ghost = detail > 0 && !pointerSeen;
      if (ghost) ghostDown = true;
      return ghost;
    },
    click(detail) {
      const ghost = detail > 0 && !pointerSeen && ghostDown;
      pointerSeen = false;
      ghostDown = false;
      return ghost;
    },
  };
}
