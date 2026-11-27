// Pure decisions of the Settings Area: which view the status answer selects, where the password form puts a server
// message, and how the header finds the last configuration change (ghostlink-admin-maps Req 8.17, 10.9-10.11, 25.11, 25.12).
import { settingsLabels } from "../../copy/terms";
import type { AdminError, AdminStatus, ApiResult, AuditEntry } from "./admin-api";

export type RootView =
  | { kind: "loading" }
  /** The server was not reached. */
  | { kind: "offline"; message: string }
  /** MySQL is down: only the message and RETRY (Req 10.11). */
  | { kind: "unavailable"; message: string }
  /** No administrator exists: the notice, no form (Req 8.17, 10.10). */
  | { kind: "no-account" }
  | { kind: "sign-in" }
  /** Only the password form and Sign out (Req 25.11). */
  | { kind: "change-password"; username: string }
  | { kind: "area"; username: string };

/** The view for the answer of `GET /api/admin/status`, or `loading` before there is one. */
export function rootView(status: ApiResult<AdminStatus> | null): RootView {
  if (status === null) return { kind: "loading" };
  if (!status.ok) {
    const e = status.error;
    if (e.kind === "database") return { kind: "unavailable", message: settingsLabels.unavailable };
    return { kind: "offline", message: e.kind === "network" ? settingsLabels.offline : e.message };
  }
  const s = status.data;
  if (!s.databaseAvailable) return { kind: "unavailable", message: settingsLabels.unavailable };
  if (!s.accountsExist) return { kind: "no-account" };
  if (!s.authenticated || !s.username) return { kind: "sign-in" };
  if (s.mustChangePassword) return { kind: "change-password", username: s.username };
  return { kind: "area", username: s.username };
}

export type PasswordField = "current" | "next" | "repeat";

export interface PasswordFieldErrors {
  fields: Partial<Record<PasswordField, string>>;
  /** A message that belongs to no field: a lost connection, a database outage, an ended session. */
  form?: string;
}

/**
 * Where the message of a failed password change goes: the wrong current password under its field, a policy or
 * same-password refusal (422, field `newPassword`) under the new password, everything else on the form (Req 25.12).
 */
export function passwordErrorFields(error: AdminError): PasswordFieldErrors {
  if (error.code === "CURRENT_PASSWORD_WRONG") return { fields: { current: error.message } };
  if (error.status === 422 && (error.field === "newPassword" || error.field === "password")) {
    return { fields: { next: error.message } };
  }
  return { fields: {}, form: error.message };
}

/** Audit parts that record sign-ins and account changes. They do not change the configuration (Req 25.17). */
const NON_CONFIG_PARTS: ReadonlySet<string> = new Set(["AUTH", "ACCOUNT"]);

/** The newest audit entry that changed the configuration, or null when the list has none. `entries` is newest first. */
export function latestConfigChange(entries: readonly AuditEntry[]): AuditEntry | null {
  return entries.find((e) => !NON_CONFIG_PARTS.has(e.part)) ?? null;
}
