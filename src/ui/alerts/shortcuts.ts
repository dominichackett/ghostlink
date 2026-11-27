// Dashboard keyboard shortcuts of design.md "Keyboard shortcuts" (Req 46.8, 49.2).
// This list is the one source of both the help table (`ShortcutHelp`) and the global handler
// (`src/dashboard/console/shortcuts.ts`), so the two cannot drift apart.

export type ShortcutId =
  | "focus-alerts"
  | "focus-fleet"
  | "focus-tickets"
  | "focus-map"
  | "new-ticket"
  | "acknowledge"
  | "toggle-theme"
  | "focus-filter"
  | "help"
  | "open-settings"
  | "close"
  | "grid";

/** Who acts on the key: the console handler, the open Radix dialog, or the focused grid or map itself. */
export type ShortcutOwner = "console" | "dialog" | "grid";

export interface Shortcut {
  id: ShortcutId;
  /** Text of the help table. */
  keys: string;
  action: string;
  /** `KeyboardEvent.key` values that trigger it, compared without case. */
  match: readonly string[];
  owner: ShortcutOwner;
}

export const SHORTCUTS: readonly Shortcut[] = [
  { id: "focus-alerts", keys: "1", action: "Focus the Alert Area", match: ["1"], owner: "console" },
  { id: "focus-fleet", keys: "2", action: "Focus the fleet table", match: ["2"], owner: "console" },
  { id: "focus-tickets", keys: "3", action: "Focus the ticket list", match: ["3"], owner: "console" },
  { id: "focus-map", keys: "4", action: "Focus the map (then arrow keys pan, + and - zoom)", match: ["4"], owner: "console" },
  { id: "new-ticket", keys: "N", action: "New ticket", match: ["n"], owner: "console" },
  { id: "acknowledge", keys: "A", action: "Acknowledge the selected alert", match: ["a"], owner: "console" },
  { id: "toggle-theme", keys: "D", action: "Toggle dark and light theme", match: ["d"], owner: "console" },
  { id: "focus-filter", keys: "/", action: "Focus the fleet filter", match: ["/"], owner: "console" },
  { id: "help", keys: "?", action: "Open the shortcut help overlay", match: ["?"], owner: "console" },
  // A single character key, so the "Single-key shortcuts" switch turns it off like the others (WCAG 2.1.4, ghostlink-admin-maps Req 10.1).
  { id: "open-settings", keys: ",", action: "Open Settings", match: [","], owner: "console" },
  // The Radix Dialog closes itself on Escape, so every overlay of the console closes the same way.
  { id: "close", keys: "Esc", action: "Close the dialog or overlay", match: ["Escape"], owner: "dialog" },
  // Handled by the grid or map that has focus (`DataTable`, the alert rows and MapLibre).
  { id: "grid", keys: "Arrows, Enter, Home, End", action: "Move through and open rows in the focused grid", match: [], owner: "grid" },
];

/** The shortcut a key triggers, or undefined. Letters match in either case. */
export function shortcutForKey(key: string): Shortcut | undefined {
  const k = key.toLowerCase();
  return SHORTCUTS.find((s) => s.match.some((m) => m.toLowerCase() === k));
}

export interface ShortcutTarget {
  tagName?: string;
  isContentEditable?: boolean;
  closest?: (selector: string) => unknown;
}

/** Single keys are ignored while an input, select, textarea or dialog has focus (Req 46.8). */
export function shouldIgnoreShortcut(target: ShortcutTarget | null | undefined): boolean {
  if (!target) return false;
  const tag = target.tagName?.toUpperCase();
  if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return true;
  if (target.isContentEditable) return true;
  return Boolean(target.closest?.('[role="dialog"], [role="alertdialog"]'));
}
