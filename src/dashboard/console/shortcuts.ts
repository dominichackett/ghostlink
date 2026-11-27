// Global keyboard shortcuts of the dispatch console (Req 46.8, 49.2, 49.3).
// The keys come from the shared `SHORTCUTS` list that `ShortcutHelp` renders, so the help table and this handler read
// one list. Each key has one handler: the panels no longer listen for `/` or `N` themselves. Escape closes the open
// Radix dialog by itself, and arrows, Enter, Home and End belong to the focused grid (`DataTable`, the alert rows) or
// to MapLibre (arrows pan, `+` and `-` zoom).
import { useEffect, useRef } from "react";
import { shortcutsEnabledNow } from "../../ui/alerts/shortcut-setting";
import { shortcutForKey, shouldIgnoreShortcut, type ShortcutId, type ShortcutTarget } from "../../ui/alerts/shortcuts";

export type FocusablePanel = "alerts" | "fleet" | "tickets" | "map";

/** What the console does for each shortcut. The shell supplies them. */
export interface ShortcutActions {
  focusPanel: (panel: FocusablePanel) => void;
  newTicket: () => void;
  acknowledgeSelectedAlert: () => void;
  toggleTheme: () => void;
  focusFleetFilter: () => void;
  openHelp: () => void;
  openSettings: () => void;
}

/** The Settings Area (ghostlink-admin-maps Req 10.1). The header link and the `,` shortcut lead here. */
export const SETTINGS_PATH = "/dashboard/settings";

export interface ShortcutKeyEvent {
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  repeat?: boolean;
  target?: ShortcutTarget | null;
}

/** Popups whose keys are typeahead or selection, not shortcuts. */
const POPUP_SELECTOR = '[role="menu"], [role="listbox"], [role="combobox"]';

/**
 * The shortcut a key event triggers, or null. Single keys are ignored while an input, select, textarea or dialog has
 * focus, while any dialog is open, and with Ctrl, Meta or Alt held (Req 46.8).
 */
export function resolveShortcut(e: ShortcutKeyEvent, dialogOpen = false, enabled = true): ShortcutId | null {
  // WCAG 2.1.4 Character Key Shortcuts (Req 49): with the "Single-key shortcuts" switch off, every character key
  // shortcut (1-4, N, A, D, comma, / and ?) is ignored. Esc and the grid keys are not character key shortcuts and are not
  // handled here, so the switch does not touch them.
  if (!enabled) return null;
  if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return null;
  const shortcut = shortcutForKey(e.key);
  if (!shortcut || shortcut.owner !== "console") return null;
  if (dialogOpen || shouldIgnoreShortcut(e.target) || e.target?.closest?.(POPUP_SELECTOR)) return null;
  return shortcut.id;
}

/** Runs the action of a shortcut. */
export function runShortcut(id: ShortcutId, actions: ShortcutActions): void {
  switch (id) {
    case "focus-alerts": actions.focusPanel("alerts"); break;
    case "focus-fleet": actions.focusPanel("fleet"); break;
    case "focus-tickets": actions.focusPanel("tickets"); break;
    case "focus-map": actions.focusPanel("map"); break;
    case "new-ticket": actions.newTicket(); break;
    case "acknowledge": actions.acknowledgeSelectedAlert(); break;
    case "toggle-theme": actions.toggleTheme(); break;
    case "focus-filter": actions.focusFleetFilter(); break;
    case "help": actions.openHelp(); break;
    case "open-settings": actions.openSettings(); break;
    case "close":
    case "grid":
      break; // owned by the dialog and the grid
  }
}

// ---------------------------------------------------------------------------------------------------------------
// DOM actions. They read the console markup (`data-panel`, `role`), like the shell's own tests do.

/** Where focus lands for each panel, most specific first: the active row of its grid, then the first control. */
export const PANEL_FOCUS_SELECTORS: Record<FocusablePanel, readonly string[]> = {
  alerts: ['li[data-alert-id][tabindex="0"]', "button:not(:disabled)"],
  fleet: ['[role="grid"] [role="row"][tabindex="0"]', '[role="grid"]'],
  tickets: ['[role="grid"] [role="row"][tabindex="0"]', '[role="grid"]'],
  // MapLibre listens for keys on the canvas container, so focus goes to the canvas it owns.
  map: ["canvas", '[role="application"]'],
};

type FocusRoot = Pick<ParentNode, "querySelector">;

/** Moves focus to the grid of a panel. Falls back to the panel cell. Returns the element that took focus, or null. */
export function focusPanelGrid(panel: FocusablePanel, root: FocusRoot = document): HTMLElement | null {
  const cell = root.querySelector<HTMLElement>(`[data-panel="${panel}"]`);
  if (!cell) return null;
  for (const selector of PANEL_FOCUS_SELECTORS[panel]) {
    const el = cell.querySelector<HTMLElement>(selector);
    if (!el) continue;
    if (el.tabIndex < 0 && !el.hasAttribute("tabindex")) el.tabIndex = -1;
    el.focus();
    if (document.activeElement === el) return el;
  }
  cell.focus();
  return document.activeElement === cell ? cell : null;
}

/** `/`: focuses the filter of the fleet table. */
export function focusFleetFilter(root: FocusRoot = document): boolean {
  const input = root.querySelector<HTMLInputElement>('[data-panel="fleet"] [data-focus-target="fleet-filter"] input');
  if (!input) return false;
  input.focus();
  return document.activeElement === input;
}

/**
 * `A`: presses ACK of the selected alert, the row the user last focused or clicked, or the top active alert when none is
 * selected. It goes through the ACK button, so the server call and the error line are those of a click.
 */
export function acknowledgeSelectedAlert(root: Pick<ParentNode, "querySelectorAll"> = document): string | null {
  const rows = Array.from(root.querySelectorAll<HTMLElement>('[data-panel="alerts"] li[data-alert-id][data-status="ACTIVE"]'));
  const row = rows.find((r) => r.dataset.selected === "true") ?? rows[0];
  const button = row?.querySelector<HTMLButtonElement>('button[data-action="acknowledge"]');
  if (!row || !button) return null;
  button.click();
  return row.dataset.alertId ?? null;
}

/** True while any modal dialog is open. */
export function dialogIsOpen(root: FocusRoot = document): boolean {
  return root.querySelector('[role="dialog"], [role="alertdialog"]') !== null;
}

/** The keydown listener of the console. `preventDefault` stops the key from typing into a page that has no field. */
export function createShortcutListener(
  actions: () => ShortcutActions,
  root: FocusRoot = document,
  enabled: () => boolean = shortcutsEnabledNow,
): (e: KeyboardEvent) => void {
  return (e) => {
    if (e.defaultPrevented) return;
    const id = resolveShortcut(
      { key: e.key, ctrlKey: e.ctrlKey, metaKey: e.metaKey, altKey: e.altKey, repeat: e.repeat, target: e.target as Element | null },
      dialogIsOpen(root),
      enabled(),
    );
    if (!id) return;
    e.preventDefault();
    runShortcut(id, actions());
  };
}

/** Mounts the console shortcut handler on the document. The actions may change on every render. */
export function useConsoleShortcuts(actions: ShortcutActions): void {
  const latest = useRef(actions);
  latest.current = actions;
  useEffect(() => {
    const listener = createShortcutListener(() => latest.current);
    document.addEventListener("keydown", listener);
    return () => document.removeEventListener("keydown", listener);
  }, []);
}

/** The shell's actions: the DOM actions above plus the parts only the shell owns. */
export function domShortcutActions(own: Pick<ShortcutActions, "newTicket" | "toggleTheme" | "openHelp">): ShortcutActions {
  return {
    ...own,
    openSettings: () => { window.location.assign(SETTINGS_PATH); },
    focusPanel: (panel) => { focusPanelGrid(panel); },
    acknowledgeSelectedAlert: () => { acknowledgeSelectedAlert(); },
    focusFleetFilter: () => { focusFleetFilter(); },
  };
}
