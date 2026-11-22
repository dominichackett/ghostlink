import { escape, escapeId } from "mysql2";

/**
 * Least-privilege grants for the application user (Req 14.6, 37.7, 38.4, 38.8).
 * - `tonnage_corrections` and `volume_audit`: INSERT and SELECT only (append-only audit).
 * - `pour_records` and `returned_concrete`: SELECT, INSERT and UPDATE, no DELETE.
 * - Every other table: SELECT, INSERT, UPDATE and DELETE.
 * An administrator runs these once, after migrations (the application user has no DDL rights).
 * They only add privileges, so a broader grant made earlier (for example `ON db.*`) must be revoked by the operator.
 */

export const APPEND_ONLY_TABLES = ["tonnage_corrections", "volume_audit"] as const;
export const NO_DELETE_TABLES = ["pour_records", "returned_concrete"] as const;
export const FULL_ACCESS_TABLES = [
  "frames", "trucks", "positions", "inventory", "demurrage_events", "tonnage_log", "hydration_timers", "alerts",
  "tickets", "ticket_deliveries", "ticket_downlink_counters", "event_log",
] as const;

const NAME = /^[A-Za-z0-9_$.-]{1,64}$/;

export function buildPrivilegeStatements(opts: { database: string; user: string; host?: string }): string[] {
  const host = opts.host ?? "%";
  for (const v of [opts.database, opts.user]) {
    if (!NAME.test(v)) throw new Error(`Invalid MySQL identifier: ${v}`);
  }
  if (!/^[A-Za-z0-9_.%:-]{1,255}$/.test(host)) throw new Error(`Invalid MySQL host: ${host}`);
  const account = `${escape(opts.user)}@${escape(host)}`;
  const on = (t: string) => `${escapeId(opts.database)}.${escapeId(t)}`;
  const grant = (privs: string, tables: readonly string[]) =>
    tables.map((t) => `GRANT ${privs} ON ${on(t)} TO ${account}`);
  return [
    ...grant("SELECT, INSERT, UPDATE, DELETE", FULL_ACCESS_TABLES),
    ...grant("SELECT, INSERT, UPDATE", NO_DELETE_TABLES),
    ...grant("SELECT, INSERT", APPEND_ONLY_TABLES),
  ];
}
