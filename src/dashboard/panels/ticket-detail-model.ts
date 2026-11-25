// Pure model of the ticket detail (task 20.8; Req 38.8, 39.1, 39.4). It reads the body of `GET /api/tickets/{id}`
// (latest revision, revisions, delivery attempts), the body of `GET /api/pours/{id}/audit` and the Pour Record of the sync
// snapshot. Volumes are integer tenths of m³, charges are integer cents, waits are seconds. No React, so Node tests drive it.
import type { Wire } from "../../server/sync/messages";
import type { VolumeCorrectionTarget } from "./open-actions";

const str = (w: Wire, k: string): string | null => (typeof w[k] === "string" ? (w[k] as string) : null);
const num = (w: Wire, k: string): number | null => (typeof w[k] === "number" && Number.isFinite(w[k]) ? (w[k] as number) : null);
const isObj = (v: unknown): v is Wire => v !== null && typeof v === "object" && !Array.isArray(v);
const time = (w: Wire, k: string): number | null => {
  const s = str(w, k);
  if (s === null) return null;
  const t = Date.parse(s);
  return Number.isNaN(t) ? null : t;
};

export interface RevisionRow {
  revision: number;
  /** `ISSUE` or `CANCEL`. */
  action: string;
  ticketStatus: string;
  deliveryState: string;
  customer: string;
  jobSite: string;
  mixDesign: string;
  volumeTenths: number;
  batchMs: number | null;
  storedMs: number | null;
}

export interface AttemptRow {
  revision: number;
  attemptNo: number;
  transport: string;
  startedMs: number | null;
  endedMs: number | null;
  result: string;
}

export interface TicketHistory {
  /** Latest revision as the server stores it. */
  latest: Wire;
  /** Newest revision first. */
  revisions: RevisionRow[];
  /** Oldest attempt first. */
  attempts: AttemptRow[];
}

/** The history of a `GET /api/tickets/{id}` body, or null when the body has no latest revision. */
export function parseTicketHistory(body: unknown): TicketHistory | null {
  if (!isObj(body) || !isObj(body.ticket)) return null;
  const revisions: RevisionRow[] = [];
  for (const r of Array.isArray(body.revisions) ? body.revisions : []) {
    if (!isObj(r) || num(r, "revision") === null) continue;
    revisions.push({
      revision: num(r, "revision")!,
      action: str(r, "action") ?? "",
      ticketStatus: str(r, "ticketStatus") ?? "",
      deliveryState: str(r, "deliveryState") ?? "",
      customer: str(r, "customer") ?? "",
      jobSite: str(r, "jobSite") ?? "",
      mixDesign: str(r, "mixDesign") ?? "",
      volumeTenths: num(r, "volumeTenths") ?? 0,
      batchMs: time(r, "batchTime"),
      storedMs: time(r, "createdAt"),
    });
  }
  const attempts: AttemptRow[] = [];
  for (const a of Array.isArray(body.attempts) ? body.attempts : []) {
    if (!isObj(a) || num(a, "attemptNo") === null) continue;
    attempts.push({
      revision: num(a, "revision") ?? 0,
      attemptNo: num(a, "attemptNo")!,
      transport: str(a, "transport") ?? "",
      startedMs: time(a, "startedAt"),
      endedMs: time(a, "endedAt"),
      result: str(a, "result") ?? "",
    });
  }
  return {
    latest: body.ticket,
    revisions: revisions.sort((a, b) => b.revision - a.revision),
    attempts: attempts.sort((a, b) => a.revision - b.revision || a.attemptNo - b.attemptNo),
  };
}

export interface AuditRow {
  id: number;
  actorKind: string;
  actor: string;
  atMs: number | null;
  oldPouredTenths: number | null;
  oldReturnedTenths: number | null;
  oldReasonCode: number | null;
  newPouredTenths: number;
  newReturnedTenths: number;
  newReasonCode: number;
}

/** Volume Audit Entries in ascending time order, ties by id (Req 38.8). A malformed entry is skipped. */
export function parseAudit(body: unknown): AuditRow[] | null {
  if (!isObj(body) || !Array.isArray(body.audit)) return null;
  const rows: AuditRow[] = [];
  for (const e of body.audit) {
    if (!isObj(e)) continue;
    const id = num(e, "id");
    const newPoured = num(e, "newPouredTenths");
    const newReturned = num(e, "newReturnedTenths");
    if (id === null || newPoured === null || newReturned === null) continue;
    rows.push({
      id,
      actorKind: str(e, "actorKind") ?? "",
      actor: str(e, "actor") ?? "",
      atMs: time(e, "at"),
      oldPouredTenths: num(e, "oldPouredTenths"),
      oldReturnedTenths: num(e, "oldReturnedTenths"),
      oldReasonCode: num(e, "oldReasonCode"),
      newPouredTenths: newPoured,
      newReturnedTenths: newReturned,
      newReasonCode: num(e, "newReasonCode") ?? 0,
    });
  }
  return rows.sort((a, b) => (a.atMs ?? 0) - (b.atMs ?? 0) || a.id - b.id);
}

export interface PourRecordView {
  orderedTenths: number;
  pouredTenths: number | null;
  returnedTenths: number | null;
  /** Configured label of the Return Reason Code, `Code n` when it is not configured, null for `NONE` or no report. */
  reason: string | null;
  signee: string | null;
  arrivedMs: number | null;
  pourStartedMs: number | null;
  pourCompleteMs: number | null;
  returnedMs: number | null;
  onSiteWaitSec: number | null;
  pourDurationSec: number | null;
  /** Site Demurrage charge in cents, null when none is billed (Req 39.1). */
  siteDemurrageCents: number | null;
  corrected: boolean;
}

/** Label of a Return Reason Code. `0` is `NONE`, which has no label. */
export function reasonOf(code: number | null, labels: ReadonlyMap<number, string>): string | null {
  return code === null || code === 0 ? null : labels.get(code) ?? `Code ${code}`;
}

/**
 * The Pour Record fields of Requirement 39 criterion 1 and the times of Requirement 36, from the Pour Record of the
 * sync snapshot. Null when the ticket has no Pour Record (the detail then shows the `empty` state of the section).
 */
export function buildPourRecord(
  pour: Wire | null, ticketVolumeTenths: number, siteDemurrageCents: number | null, labels: ReadonlyMap<number, string> = new Map(),
): PourRecordView | null {
  if (!pour) return null;
  return {
    orderedTenths: num(pour, "orderedTenths") ?? ticketVolumeTenths,
    pouredTenths: num(pour, "pouredTenths"),
    returnedTenths: num(pour, "returnedTenths"),
    reason: reasonOf(num(pour, "reasonCode"), labels),
    signee: str(pour, "signeeName"),
    arrivedMs: time(pour, "arrivedAt"),
    pourStartedMs: time(pour, "pourStartedAt"),
    pourCompleteMs: time(pour, "pourCompleteAt"),
    returnedMs: time(pour, "returnedAt"),
    onSiteWaitSec: num(pour, "onSiteWaitSec"),
    pourDurationSec: num(pour, "pourDurationSec"),
    siteDemurrageCents,
    corrected: pour.corrected === true,
  };
}

/** Target of the volume correction dialog when it is opened from the ticket detail instead of a Volume Review alert. */
export function volumeTargetFor(ticketId: number, callSign: string | null): VolumeCorrectionTarget {
  return { alertId: `ticket-${ticketId}`, ticketId, callSign };
}
