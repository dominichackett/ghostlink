import type { ReactNode } from "react";
import * as RadixToggle from "@radix-ui/react-toggle";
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

/** Two-state button on Radix Toggle (Req 41.4). */
export function Toggle({ pressed, defaultPressed, onPressedChange, disabled, label, children }: ToggleProps) {
  return (
    <RadixToggle.Root
      className={styles.toggle}
      pressed={pressed}
      defaultPressed={defaultPressed}
      onPressedChange={onPressedChange}
      disabled={disabled}
      aria-label={label}
    >
      {children}
    </RadixToggle.Root>
  );
}
