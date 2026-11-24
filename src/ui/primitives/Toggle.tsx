import type { ReactNode } from "react";
import * as RadixToggle from "@radix-ui/react-toggle";
import { Icon } from "../icons/Icon";
import { cx } from "../cx";
import styles from "./Toggle.module.css";

export interface ToggleProps {
  pressed?: boolean;
  defaultPressed?: boolean;
  onPressedChange?: (pressed: boolean) => void;
  disabled?: boolean;
  /** Required when the children are an icon only. */
  label?: string;
  children: ReactNode;
}

/**
 * Two-state button on Radix Toggle (Req 41.4). The pressed state is an accent fill and border plus a check icon, so it
 * differs from the unpressed state by shape and text contrast, not by colour alone (Req 49.3).
 */
export function Toggle({ pressed, defaultPressed, onPressedChange, disabled, label, children }: ToggleProps) {
  return (
    <RadixToggle.Root
      className={cx(styles.toggle, styles.choice)}
      pressed={pressed}
      defaultPressed={defaultPressed}
      onPressedChange={onPressedChange}
      disabled={disabled}
      aria-label={label}
    >
      <span className={styles.mark} aria-hidden="true">
        <Icon id="check" size="sm" />
      </span>
      {children}
    </RadixToggle.Root>
  );
}
