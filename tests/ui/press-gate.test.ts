// Activation rules of the Driver status button and the ghost-tap tracker (Req 45.1, 45.9, 49.1).
// Each test replays the events one input path sends and counts activations.
import { describe, expect, it } from "vitest";
import { CLICK_ECHO_MS, createGhostTracker, createPressGate, type PressGate } from "../../src/ui/press-gate";

type Step =
  | { t: "down"; inside?: boolean; time?: number }
  | { t: "up"; inside?: boolean; time?: number }
  | { t: "cancel" }
  | { t: "click"; time?: number };

/** Replays a sequence of events on one gate and returns how many times the button activated. */
function replay(steps: Step[], gate: PressGate = createPressGate()): number {
  let activations = 0;
  for (const s of steps) {
    if (s.t === "down") gate.pointerDown({ inside: s.inside ?? true, time: s.time ?? 0 });
    else if (s.t === "up") {
      if (gate.pointerUp({ inside: s.inside ?? true, time: s.time ?? 0 })) activations += 1;
    } else if (s.t === "cancel") gate.pointerCancel();
    else if (gate.click({ time: s.time ?? 0 })) activations += 1;
  }
  return activations;
}

describe("press gate: every input path activates once (Req 45.9, 49.1)", () => {
  it("touch or mouse: pointer-up inside activates, and the echo click does not", () => {
    expect(replay([{ t: "down" }, { t: "up", time: 100 }])).toBe(1);
    expect(replay([{ t: "down" }, { t: "up", time: 100 }, { t: "click", time: 101 }])).toBe(1);
  });

  it("touch: the echo click after a pointer-up is swallowed once, a later click activates", () => {
    expect(replay([{ t: "down" }, { t: "up", time: 100 }, { t: "click", time: 101 }, { t: "click", time: 150 }])).toBe(2);
  });

  it("an echo click that comes after the echo window is a new activation", () => {
    expect(replay([{ t: "down" }, { t: "up", time: 100 }, { t: "click", time: 100 + CLICK_ECHO_MS + 1 }])).toBe(2);
  });

  it("slide-off: pointer-up outside does not activate, and the click the browser still sends does not either", () => {
    expect(replay([{ t: "down" }, { t: "up", inside: false, time: 100 }])).toBe(0);
    expect(replay([{ t: "down" }, { t: "up", inside: false, time: 100 }, { t: "click", time: 101 }])).toBe(0);
  });

  it("pointer cancel does not activate", () => {
    expect(replay([{ t: "down" }, { t: "cancel" }])).toBe(0);
  });

  it("keyboard: Enter or Space sends a click with no pointer events, and activates once", () => {
    expect(replay([{ t: "click" }])).toBe(1);
  });

  it("assistive technology: a bare click with no pointer events activates once", () => {
    expect(replay([{ t: "click", time: 5_000 }])).toBe(1);
  });

  it("assistive technology: synthetic pointer events outside the button are ignored and the click activates once", () => {
    const gate = createPressGate();
    expect(gate.pointerDown({ inside: false, time: 10 })).toBe(false);
    expect(gate.pressed).toBe(false);
    expect(replay([{ t: "up", inside: false, time: 11 }, { t: "click", time: 12 }], gate)).toBe(1);
  });

  it("assistive technology: a pointer-up with no pointer-down does nothing and the click activates once", () => {
    expect(replay([{ t: "up", time: 10 }, { t: "click", time: 11 }])).toBe(1);
  });

  it("a click while a real press is still down is not an activation", () => {
    expect(replay([{ t: "down" }, { t: "click", time: 10 }])).toBe(0);
  });

  it("a touch tap followed by a keyboard press activates twice, once each", () => {
    expect(replay([{ t: "down" }, { t: "up", time: 100 }, { t: "click", time: 101 }, { t: "click", time: 3_000 }])).toBe(2);
  });
});

describe("ghost tracker (Req 45.1)", () => {
  it("a ghost mousedown with no pointerdown marks the click after it as a ghost", () => {
    const t = createGhostTracker();
    expect(t.mouseDown(1)).toBe(true);
    expect(t.click(1)).toBe(true);
  });

  it("a real tap (pointerdown, mousedown, click) passes", () => {
    const t = createGhostTracker();
    t.pointerDown();
    expect(t.mouseDown(1)).toBe(false);
    expect(t.click(1)).toBe(false);
  });

  it("keyboard activation (click with detail 0) passes", () => {
    const t = createGhostTracker();
    expect(t.click(0)).toBe(false);
  });

  it("assistive technology: a bare click, even with detail 1 and no pointer events, passes", () => {
    const t = createGhostTracker();
    expect(t.click(1)).toBe(false);
  });

  it("a ghost does not make the next bare click a ghost", () => {
    const t = createGhostTracker();
    t.mouseDown(1);
    expect(t.click(1)).toBe(true);
    expect(t.click(1)).toBe(false);
  });

  it("a real tap after a ghost mousedown clears the mark", () => {
    const t = createGhostTracker();
    t.mouseDown(1);
    t.pointerDown();
    expect(t.click(1)).toBe(false);
  });
});
