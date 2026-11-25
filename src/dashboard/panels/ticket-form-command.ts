// Command that opens the new-ticket form (Req 46.8, 49.2). The console shortcut handler (src/dashboard/console/shortcuts.ts)
// maps `N` to `openTicketForm()`, which opens the form of the mounted ticket panel. The panel has no key handler of its own.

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
