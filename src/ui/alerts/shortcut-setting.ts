// On/off setting of the single-character shortcuts of the dashboard, saved per browser in localStorage like the theme
// (`src/dashboard/theme-store.ts`) and the LISTEN choice (`header-controls.ts`).
// WCAG 2.1.4 Character Key Shortcuts (Req 49): a shortcut made of one character key must be able to be turned off.
// Esc and the grid keys are not character key shortcuts, so they ignore this setting. The shortcut list stays the one
// source in `./shortcuts.ts`; the console handler asks `readShortcutsEnabled` before it resolves a key.
import { useCallback, useSyncExternalStore } from "react";

export const SHORTCUTS_STORAGE_KEY = "ghostlink_dash_shortcuts";
/** Single-key shortcuts are on until the user turns them off. */
export const DEFAULT_SHORTCUTS_ENABLED = true;

export type ShortcutSettingStorage = Pick<Storage, "getItem" | "setItem">;

function defaultStorage(): ShortcutSettingStorage | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

export function readShortcutsEnabled(storage: ShortcutSettingStorage | null = defaultStorage()): boolean {
  try {
    const v = storage?.getItem(SHORTCUTS_STORAGE_KEY);
    if (v === "off") return false;
    if (v === "on") return true;
    return DEFAULT_SHORTCUTS_ENABLED;
  } catch {
    return DEFAULT_SHORTCUTS_ENABLED;
  }
}

const listeners = new Set<() => void>();

export function writeShortcutsEnabled(enabled: boolean, storage: ShortcutSettingStorage | null = defaultStorage()): void {
  try {
    storage?.setItem(SHORTCUTS_STORAGE_KEY, enabled ? "on" : "off");
  } catch {
    // Storage unavailable: the setting applies to this page only, so the switch stays honest for the session.
    memoryOverride = enabled;
  }
  if (storage === defaultStorage()) for (const l of [...listeners]) l();
}

// Used only when localStorage throws, so the switch still works for the session.
let memoryOverride: boolean | null = null;

/** Current value for the console handler and the switch. */
export function shortcutsEnabledNow(): boolean {
  try {
    if (typeof localStorage !== "undefined" && localStorage.getItem(SHORTCUTS_STORAGE_KEY) !== null) return readShortcutsEnabled();
  } catch {
    // fall through to the memory value
  }
  return memoryOverride ?? DEFAULT_SHORTCUTS_ENABLED;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (e: StorageEvent) => { if (e.key === null || e.key === SHORTCUTS_STORAGE_KEY) listener(); };
  if (typeof window !== "undefined") window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    if (typeof window !== "undefined") window.removeEventListener("storage", onStorage);
  };
}

/** The switch state and its setter. Server and first render read the default, then the stored value. */
export function useShortcutsEnabled(): [boolean, (enabled: boolean) => void] {
  const enabled = useSyncExternalStore(subscribe, shortcutsEnabledNow, () => DEFAULT_SHORTCUTS_ENABLED);
  const set = useCallback((v: boolean) => { writeShortcutsEnabled(v); }, []);
  return [enabled, set];
}
