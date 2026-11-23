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
}

/** Modal dialog on Radix Dialog. Radius 3, overlay elevation, 120 ms fade (Req 41.4, 42.6, 42.7). */
export function Dialog({
  open, defaultOpen, onOpenChange, trigger, title, description, closeLabel = "Close", children, footer,
}: DialogProps) {
  return (
    <RadixDialog.Root open={open} defaultOpen={defaultOpen} onOpenChange={onOpenChange}>
      {trigger ? <RadixDialog.Trigger asChild>{trigger}</RadixDialog.Trigger> : null}
      <RadixDialog.Portal>
        <RadixDialog.Overlay className={styles.overlay} />
        <RadixDialog.Content className={`${overlay.surface} ${styles.content}`}>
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
