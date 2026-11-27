// What the Settings Area hands to the form or view of an entry (ghostlink-admin-maps Req 10.5, 10.9, 10.13, 10.14).
import type { AdminApi, AdminError, AuditEntry, ConfigSource, ConfigView } from "./admin-api";

/** The configuration header: loading, failed, or the version, source, latest change and the configuration itself. */
export type MetaState =
  | { state: "loading" }
  | { state: "error"; error: AdminError }
  | { state: "ready"; version: number; source: ConfigSource | null; last: AuditEntry | null | "older"; config: ConfigView };

export interface EntryContext {
  api: AdminApi;
  meta: MetaState;
  /** The signed-in Admin Username. */
  username: string;
  /**
   * Reads the configuration again. `silent` keeps the forms on screen while it loads, for a refresh after a save. Without it
   * the entry shows its loading state, so a reload after a conflict visibly replaces the values.
   */
  reload: (silent?: boolean) => void;
  /** Says through the polite live region that the configuration changed, and shows the message (Req 10.5). */
  announce: (message: string) => void;
  /** Tells the Settings Area whether the form holds unsaved changes (Req 10.14). */
  setDirty: (dirty: boolean) => void;
  /** A request answered 401: the page returns to the sign-in form. */
  onSessionEnded: () => void;
}
