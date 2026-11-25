// Command that opens the new-ticket form (Req 46.8, 49.2). The ticket panel listens for `N` itself, as the fleet panel
// does for `/`. The global shortcut handler of task 20.13 binds `N` and the shortcut help to `openTicketForm()`, which
// opens the form of the mounted ticket panel from anywhere.

const listeners = new Set<() => void>();

/** Opens the new-ticket form. Returns false when no ticket panel is mounted to open it. */
export function openTicketForm(): boolean {
  if (listeners.size === 0) return false;
  for (const l of [...listeners]) l();
  return true;
}

/** Registers the opener of a mounted ticket panel and returns the function that removes it. */
export function onOpenTicketForm(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export interface NewTicketKeyEvent {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  targetTag?: string;
  targetEditable?: boolean;
  /** A dialog is already open, so the key belongs to it. */
  dialogOpen?: boolean;
}

/** `N` opens the form, except while typing in a field or while a dialog is open (Req 46.8, 49.2). */
export function isNewTicketShortcut(e: NewTicketKeyEvent): boolean {
  if (e.key !== "n" && e.key !== "N") return false;
  if (e.ctrlKey || e.metaKey || e.altKey || e.dialogOpen || e.targetEditable) return false;
  return !["INPUT", "SELECT", "TEXTAREA"].includes(e.targetTag ?? "");
}
