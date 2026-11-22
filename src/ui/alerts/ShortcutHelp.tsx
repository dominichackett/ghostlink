"use client";

import { useEffect, useState } from "react";
import { Dialog } from "../primitives/Dialog";
import { SHORTCUTS, shouldIgnoreShortcut } from "./shortcuts";
import styles from "./ShortcutHelp.module.css";

export interface ShortcutHelpProps {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

/** Radix Dialog that lists the dashboard shortcuts. `?` opens it (Req 46.8, 49.2). */
export function ShortcutHelp({ open, onOpenChange }: ShortcutHelpProps) {
  const [inner, setInner] = useState(false);
  const controlled = open !== undefined;
  const isOpen = controlled ? open : inner;
  const setOpen = (v: boolean) => {
    if (!controlled) setInner(v);
    onOpenChange?.(v);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "?" || e.ctrlKey || e.metaKey || e.altKey) return;
      if (shouldIgnoreShortcut(e.target as Element | null)) return;
      e.preventDefault();
      if (controlled) onOpenChange?.(true);
      else setInner(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [controlled, onOpenChange]);

  return (
    <Dialog open={isOpen} onOpenChange={setOpen} title="KEYBOARD SHORTCUTS" description="Single keys are ignored while a field or dialog has focus.">
      <table className={styles.table}>
        <thead>
          <tr><th scope="col">Key</th><th scope="col">Action</th></tr>
        </thead>
        <tbody>
          {SHORTCUTS.map((s) => (
            <tr key={s.keys}>
              <td><kbd className={styles.key}>{s.keys}</kbd></td>
              <td>{s.action}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Dialog>
  );
}
