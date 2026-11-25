"use client";

import { useRef, useState, type PointerEvent, type MouseEvent, type KeyboardEvent } from "react";
import { LOAD_STATUS_VISUALS, type LoadStatusName } from "../design/status";
import type { IconId } from "./icons/registry";
import { Icon } from "./icons/Icon";
import { cx } from "./cx";
import { createPressGate, type PressGate } from "./press-gate";
import styles from "./StatusButton.module.css";

export type StatusButtonState = "idle" | "pressed" | "disabled" | "confirmed";

export interface StatusButtonProps {
  status: LoadStatusName;
  /** Configured operational term in upper case (Req 48.3). Defaults to the table label. */
  label?: string;
  /** `pressed` is also shown while the pointer is down. `disabled` holds during a Status Transmission (Req 5.7). */
  state?: StatusButtonState;
  /**
   * Called once per activation: on `pointerup` inside the button (touch, mouse), or on a `click` that no pointer
   * sequence preceded (keyboard Enter and Space, VoiceOver and TalkBack double-tap) (Req 45.9, 49.1).
   */
  onActivate: (status: LoadStatusName) => void;
  /** Spans both columns of the button grid. */
  wide?: boolean;
  className?: string;
}

function insideBounds(e: PointerEvent<HTMLButtonElement>): boolean {
  const r = e.currentTarget.getBoundingClientRect();
  return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
}

/**
 * Driver status button, 64 px minimum (Req 45.1, 45.9, 45.10). The pressed state is set in the
 * `pointerdown` handler with a 0 ms transition. A finger that slides off the button cancels the tap.
 * There is no hover style (Req 45.7). The activation rules are in `press-gate.ts`.
 */
export function StatusButton({ status, label, state = "idle", onActivate, wide, className }: StatusButtonProps) {
  const [down, setDown] = useState(false);
  const gate = useRef<PressGate | null>(null);
  if (gate.current === null) gate.current = createPressGate();
  const g = gate.current;
  const visual = LOAD_STATUS_VISUALS[status];
  const disabled = state === "disabled";
  const shown: StatusButtonState = !disabled && down ? "pressed" : state;

  const onPointerDown = (e: PointerEvent<HTMLButtonElement>) => {
    if (disabled || e.button > 0) return;
    if (!g.pointerDown({ inside: insideBounds(e), time: e.timeStamp })) return;
    // A mouse or pen released outside the button would otherwise leave it pressed. Touch captures implicitly.
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Not an active pointer (synthetic event): the pressed state still applies.
    }
    setDown(true);
  };
  const onPointerUp = (e: PointerEvent<HTMLButtonElement>) => {
    const activate = g.pointerUp({ inside: insideBounds(e), time: e.timeStamp });
    setDown(false);
    if (!disabled && activate) onActivate(status);
  };
  const onPointerCancel = () => {
    g.pointerCancel();
    setDown(false);
  };
  const onClick = (e: MouseEvent<HTMLButtonElement>) => {
    e.preventDefault();
    if (g.click({ time: e.timeStamp }) && !disabled) onActivate(status);
  };
  // Holding Enter repeats `click` in browsers. One press activates once.
  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.repeat && e.key === "Enter") e.preventDefault();
  };

  return (
    <button
      type="button"
      className={cx(styles.button, className)}
      data-state={shown}
      data-tone={visual.colorToken}
      data-wide={wide ? "true" : undefined}
      data-status={status}
      disabled={disabled}
      onPointerDown={onPointerDown}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onKeyDown={onKeyDown}
      onClick={onClick}
    >
      <Icon id={visual.iconId as IconId} size="xl" className={styles.icon} />
      <span className={styles.label}>{label ?? visual.label.toUpperCase()}</span>
    </button>
  );
}
