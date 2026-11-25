"use client";

import { useState } from "react";
import { Dialog } from "../primitives/Dialog";
import { SHORTCUTS } from "./shortcuts";
import styles from "./ShortcutHelp.module.css";

export interface ShortcutHelpProps {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

/**
 * Radix Dialog that lists the dashboard shortcuts (Req 46.8, 49.2). The rows come from the shared `SHORTCUTS` list that
 * the console handler also reads. The `?` key is handled by that console handler, which sets `open`.
 */
export function ShortcutHelp({ open, onOpenChange }: ShortcutHelpProps) {
  const [inner, setInner] = useState(false);
  const controlled = open !== undefined;
  const isOpen = controlled ? open : inner;
  const setOpen = (v: boolean) => {
    if (!controlled) setInner(v);
    onOpenChange?.(v);
  };

  return (
    <Dialog open={isOpen} onOpenChange={setOpen} title="KEYBOARD SHORTCUTS" description="Single keys are ignored while a field or dialog has focus.">
      <ShortcutTable />
    </Dialog>
  );
}

/** The help table, one row for each entry of the shared `SHORTCUTS` list. */
export function ShortcutTable() {
  return (
    <table className={styles.table}>
      <thead>
        <tr><th scope="col">Key</th><th scope="col">Action</th></tr>
      </thead>
      <tbody>
        {SHORTCUTS.map((s) => (
          <tr key={s.id} data-shortcut={s.id}>
            <td><kbd className={styles.key}>{s.keys}</kbd></td>
            <td>{s.action}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
