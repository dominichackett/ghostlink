import type { ReactNode } from "react";
import * as RadixDialog from "@radix-ui/react-dialog";
import { IconButton } from "../icons/IconButton";
import overlay from "./OverlaySurface.module.css";
import styles from "./Dialog.module.css";

export interface DialogProps {
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Element that opens the dialog. Omit for a controlled dialog. */
  trigger?: ReactNode;
  title: string;
  description?: string;
  /** Accessible name of the close control. */
  closeLabel?: string;
  children?: ReactNode;
  /** Action buttons, right-aligned. */
  footer?: ReactNode;
  /**
   * Where focus goes on close. A dialog with a `trigger` returns focus to it. A controlled dialog without one passes
   * the element that had focus when it opened, so a keyboard user does not lose their place (WCAG 2.4.3).
   */
  returnFocusTo?: { current: HTMLElement | null };
  /**
   * `wide` is 2.25 times the default width, for a dialog that holds tables. `map` is the width of a dialog with a form
   * beside a map (`--size-dialog-map-width`), for the ticket form with the Pin Picker.
   */
  size?: "default" | "wide" | "map";
}

/** True when the target of an Escape key press sits in a control that marks itself `data-owns-escape`. */
export function ownsEscape(target: EventTarget | null): boolean {
  return Boolean((target as Element | null)?.closest?.("[data-owns-escape]"));
}

/** Modal dialog on Radix Dialog. Radius 3, overlay elevation, 120 ms fade (Req 41.4, 42.6, 42.7). */
export function Dialog({
  open, defaultOpen, onOpenChange, trigger, title, description, closeLabel = "Close", children, footer, returnFocusTo,
  size = "default",
}: DialogProps) {
  return (
    <RadixDialog.Root open={open} defaultOpen={defaultOpen} onOpenChange={onOpenChange}>
      {trigger ? <RadixDialog.Trigger asChild>{trigger}</RadixDialog.Trigger> : null}
      <RadixDialog.Portal>
        <RadixDialog.Overlay className={styles.overlay} />
        <RadixDialog.Content
          className={`${overlay.surface} ${styles.content}`}
          data-size={size === "default" ? undefined : size}
          // Radix moves focus with `preventScroll`, so when Tab wraps inside a dialog taller than the viewport the
          // focused control can stay scrolled out of view. Scroll it in (WCAG 2.4.7, 2.4.11).
          onFocus={(event) => {
            if (event.currentTarget.contains(event.target as Node)) {
              (event.target as HTMLElement).scrollIntoView?.({ block: "nearest" });
            }
          }}
          // A control inside the dialog may use Escape itself, such as the Site Pin that returns focus to a field. It
          // marks itself with `data-owns-escape`, and the dialog stays open for that key press.
          onEscapeKeyDown={(event) => {
            if (ownsEscape(event.target)) event.preventDefault();
          }}
          onCloseAutoFocus={(event) => {
            const target = returnFocusTo?.current;
            if (target?.isConnected) {
              event.preventDefault();
              target.focus();
            }
          }}
        >
          <div className={styles.header}>
            <RadixDialog.Title className={styles.title}>{title}</RadixDialog.Title>
            <RadixDialog.Close asChild>
              <IconButton icon="x" label={closeLabel} />
            </RadixDialog.Close>
          </div>
          {description ? (
            <RadixDialog.Description className={styles.description}>{description}</RadixDialog.Description>
          ) : null}
          {children}
          {footer ? <div className={styles.footer}>{footer}</div> : null}
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}
