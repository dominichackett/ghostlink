"use client";

import { useState } from "react";
import { shortcutHelpLabels } from "../../copy/terms";
import { Dialog } from "../primitives/Dialog";
import { Toggle } from "../primitives/Toggle";
import { useShortcutsEnabled } from "./shortcut-setting";
import { SHORTCUTS } from "./shortcuts";
import styles from "./ShortcutHelp.module.css";

export interface ShortcutHelpProps {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Element to focus on close. The console passes the control that had focus when the help opened. */
  returnFocusTo?: { current: HTMLElement | null };
}

/**
 * Radix Dialog that lists the dashboard shortcuts (Req 46.8, 49.2). The rows come from the shared `SHORTCUTS` list that
 * the console handler also reads. The `?` key is handled by that console handler, which sets `open`.
 * The "Single-key shortcuts" switch turns every single-character shortcut off (WCAG 2.1.4 Character Key Shortcuts, Req 49).
 * The header button always opens this dialog, so the user can turn them back on.
 */
export function ShortcutHelp({ open, onOpenChange, returnFocusTo }: ShortcutHelpProps) {
  const [enabled, setEnabled] = useShortcutsEnabled();
  const [inner, setInner] = useState(false);
  const controlled = open !== undefined;
  const isOpen = controlled ? open : inner;
  const setOpen = (v: boolean) => {
    if (!controlled) setInner(v);
    onOpenChange?.(v);
  };

  return (
    <Dialog
      open={isOpen}
      onOpenChange={setOpen}
      title="KEYBOARD SHORTCUTS"
      description="Single keys are ignored while a field or dialog has focus."
      returnFocusTo={returnFocusTo}
    >
      <div className={styles.switch} data-part="shortcut-switch">
        <Toggle pressed={enabled} onPressedChange={setEnabled}>
          <span>{shortcutHelpLabels.switchLabel}</span>
          <span className={styles.state} data-part="shortcut-state">
            {enabled ? shortcutHelpLabels.stateOn : shortcutHelpLabels.stateOff}
          </span>
        </Toggle>
      </div>
      <ShortcutTable enabled={enabled} />
      <p className={styles.note} data-part="screen-reader-note">{shortcutHelpLabels.screenReaderNote}</p>
    </Dialog>
  );
}

/** The help table, one row for each entry of the shared `SHORTCUTS` list. */
export function ShortcutTable({ enabled = true }: { enabled?: boolean }) {
  return (
    <table className={styles.table} data-shortcuts={enabled ? "on" : "off"}>
      {enabled ? null : <caption className={styles.caption} data-part="shortcuts-off">{shortcutHelpLabels.offNotice}</caption>}
      <thead>
        <tr><th scope="col">Key</th><th scope="col">Action</th></tr>
      </thead>
      <tbody>
        {SHORTCUTS.map((s) => (
          <tr key={s.id} data-shortcut={s.id} data-inactive={!enabled && s.owner === "console" ? "true" : undefined}>
            <td><kbd className={styles.key}>{s.keys}</kbd></td>
            <td>{s.action}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
