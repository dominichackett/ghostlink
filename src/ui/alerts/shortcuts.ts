// Dashboard keyboard shortcuts of design.md "Keyboard shortcuts" (Req 46.8, 49.2).

export interface Shortcut {
  keys: string;
  action: string;
}

export const SHORTCUTS: readonly Shortcut[] = [
  { keys: "1", action: "Focus the Alert Area" },
  { keys: "2", action: "Focus the fleet table" },
  { keys: "3", action: "Focus the ticket list" },
  { keys: "4", action: "Focus the map (then arrow keys pan, + and - zoom)" },
  { keys: "N", action: "New ticket" },
  { keys: "A", action: "Acknowledge the selected alert" },
  { keys: "D", action: "Toggle dark and light theme" },
  { keys: "/", action: "Focus the fleet filter" },
  { keys: "?", action: "Open the shortcut help overlay" },
  { keys: "Esc", action: "Close the dialog or overlay" },
  { keys: "Arrows, Enter, Home, End", action: "Move through and open rows in the focused grid" },
];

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
