// Volume correction session of the dialog (task 20.7; Req 36.7, 38.1, 38.4, 38.6). Plain TypeScript with no browser
// dependency, so Node tests drive it directly.
//
// Validation runs the same rules as the server: `validateVolumeCorrectionInput` and `validateVolumeCorrectionValues`
// come from `volume-correction-rules.ts`, which both sides import. Only the messages are the dialog's own.
//
// The Correction ID is made when the session starts, which is when the dialog opens, and every retry of the same
// dialog sends it again, so a repeat of a correction the server already applied returns the first result (Req 38.4).
// A 409 means the ID was first recorded for another record: the first request changed nothing, so the session takes a
// new ID and the next press of APPLY sends that one.
import { formatQuantity } from "../../copy/format";
import { volumeDialogLabels as L, volumeMessages as M } from "../../copy/terms";
import {
  MAX_DISPATCHER_LENGTH, REASON_NONE, validateVolumeCorrectionInput, validateVolumeCorrectionValues,
} from "../../server/agent/volume-correction-rules";
import type { Wire } from "../../server/sync/messages";
import { newCorrectionId } from "../correction-id";
import type { VolumeApi } from "./api";
import { parseTonnageText } from "./tonnage-correction";
import type { ReturnReasonEntry } from "./ticket-config";
import type { VolumeCorrectionTarget } from "./open-actions";

/** The ticket and its Pour Record as the dashboard holds them. Volumes are integer tenths of m³. */
export interface VolumeSubject {
  ticketId: number;
  callSign: string | null;
  ticketVolumeTenths: number;
  /** Null when the ticket has no Pour Record yet (Req 38.7). */
  pouredTenths: number | null;
  returnedTenths: number | null;
  reasonCode: number | null;
}

export interface VolumeRules {
  toleranceTenths: number;
  reasons: readonly ReturnReasonEntry[];
}

export interface VolumeFormValues {
  poured: string;
  returned: string;
  /** Return Reason Code as text. `"0"` is NONE. */
  reason: string;
  dispatcher: string;
}

export interface VolumeFieldErrors {
  poured?: string;
  returned?: string;
  reason?: string;
  dispatcher?: string;
}

const get = (w: Wire, k: string): unknown => (w as Record<string, unknown>)[k];
const num = (w: Wire, k: string): number | null => {
  const v = get(w, k);
  return typeof v === "number" && Number.isFinite(v) ? v : null;
};

/**
 * Finds the ticket of an alert target and its Pour Record in the sync snapshot. Null when the target names no ticket or
 * the ticket is not in the list.
 */
export function resolveVolumeSubject(
  target: Pick<VolumeCorrectionTarget, "ticketId" | "callSign">, tickets: readonly Wire[], pours: readonly Wire[],
): VolumeSubject | null {
  if (target.ticketId === null) return null;
  const t = tickets.find((w) => num(w, "ticketId") === target.ticketId);
  if (!t) return null;
  const volume = num(t, "volumeTenths");
  if (volume === null) return null;
  const p = pours.find((w) => num(w, "ticketId") === target.ticketId);
  const callSign = typeof get(t, "callSign") === "string" ? (get(t, "callSign") as string) : target.callSign;
  return {
    ticketId: target.ticketId, callSign, ticketVolumeTenths: volume,
    pouredTenths: p ? num(p, "pouredTenths") : null,
    returnedTenths: p ? num(p, "returnedTenths") : null,
    reasonCode: p ? num(p, "reasonCode") : null,
  };
}

const tenthsText = (tenths: number | null): string => (tenths === null ? "" : (tenths / 10).toFixed(1));

/** Values the form shows when it opens: the current volumes and reason of the Pour Record, or empty fields. */
export function initialVolumeValues(subject: VolumeSubject, dispatcher: string): VolumeFormValues {
  return {
    poured: tenthsText(subject.pouredTenths),
    returned: tenthsText(subject.returnedTenths),
    reason: String(subject.reasonCode ?? REASON_NONE),
    dispatcher,
  };
}

/** Text of a volume input to tenths, with the message of the one rule it breaks. */
function volumeTenths(text: string, field: string): { tenths: number } | { message: string } {
  const t = text.trim();
  if (/^-\d*\.?\d*$/.test(t) && /\d/.test(t)) return { message: M.negative(field) };
  const tenths = parseTonnageText(t);
  if (Number.isNaN(tenths)) return { message: M.notANumber(field) };
  if (!Number.isInteger(tenths)) {
    const shown = parseFloat((tenths / 10).toFixed(4));
    return { message: M.notTenths(field, `${shown}\u00A0m³`) };
  }
  return { tenths };
}

export interface ValidVolumes {
  newPouredTenths: number;
  newReturnedTenths: number;
  reasonCode: number;
  dispatcher: string;
}

/** Client checks that mirror Requirement 38 criterion 6, one message per failed rule. */
export function validateVolumeForm(
  values: VolumeFormValues, subject: VolumeSubject, rules: VolumeRules,
): { ok: true; value: ValidVolumes } | { ok: false; errors: VolumeFieldErrors } {
  const errors: VolumeFieldErrors = {};
  const p = volumeTenths(values.poured, L.newPoured.charAt(0) + L.newPoured.slice(1).toLowerCase());
  const r = volumeTenths(values.returned, L.newReturned.charAt(0) + L.newReturned.slice(1).toLowerCase());
  if ("message" in p) errors.poured = p.message;
  if ("message" in r) errors.returned = r.message;

  const dispatcher = values.dispatcher.trim();
  const reasonCode = Number(values.reason);
  const input = {
    correctionId: "0", ticketId: subject.ticketId, dispatcher,
    newPouredTenths: "tenths" in p ? p.tenths : 0, newReturnedTenths: "tenths" in r ? r.tenths : 0,
    newReasonCode: reasonCode,
  };
  const structural = validateVolumeCorrectionInput(input);
  if (structural && structural.kind === "invalid" && structural.field === "dispatcher") {
    errors.dispatcher = dispatcher.length === 0 ? M.dispatcherEmpty() : M.dispatcherLong(dispatcher.length, MAX_DISPATCHER_LENGTH);
  }

  if ("tenths" in p && "tenths" in r) {
    const checked = validateVolumeCorrectionValues(input, {
      ticketVolumeTenths: subject.ticketVolumeTenths, toleranceTenths: rules.toleranceTenths,
      reasonCodes: rules.reasons.map((x) => x.code), currentReasonCode: subject.reasonCode,
    });
    if (!checked.ok && checked.kind === "invalid") {
      if (checked.field === "newPouredTenths") {
        errors.poured = M.sumAboveLimit(
          formatQuantity(p.tenths, "m³"), formatQuantity(r.tenths, "m³"),
          formatQuantity(subject.ticketVolumeTenths + rules.toleranceTenths, "m³"),
        );
      } else if (checked.field === "newReasonCode") {
        errors.reason = r.tenths === 0 ? M.reasonWithoutReturn() : M.reasonRequired(formatQuantity(r.tenths, "m³"));
      }
    }
  }

  if (errors.poured || errors.returned || errors.reason || errors.dispatcher) return { ok: false, errors };
  return {
    ok: true,
    value: {
      newPouredTenths: (p as { tenths: number }).tenths, newReturnedTenths: (r as { tenths: number }).tenths,
      reasonCode, dispatcher,
    },
  };
}

export type VolumeSubmitOutcome =
  | { kind: "applied"; pour: Wire }
  | { kind: "invalid"; errors: VolumeFieldErrors; /** A 400 that names no field of the form. */ general?: string }
  /** 409: the Correction ID belongs to another record. The session now holds a new ID. */
  | { kind: "conflict"; message: string }
  /** The server was unreachable, did not know the ticket, or failed. The same ID is sent on the next try. */
  | { kind: "failed"; message: string };

const SERVER_FIELD: Record<string, keyof VolumeFieldErrors> = {
  newPoured: "poured", newReturned: "returned", reasonCode: "reason", dispatcher: "dispatcher",
};

export class VolumeCorrectionSession {
  private id: string;
  private submissions = 0;
  private applied = false;

  constructor(
    readonly subject: VolumeSubject,
    readonly rules: VolumeRules,
    private readonly api: VolumeApi,
    private readonly makeId: () => string = newCorrectionId,
  ) {
    this.id = makeId();
  }

  /** The Correction ID the next submission sends. */
  get correctionId(): string {
    return this.id;
  }

  /** Number of requests sent so far. */
  get requests(): number {
    return this.submissions;
  }

  get isApplied(): boolean {
    return this.applied;
  }

  async submit(values: VolumeFormValues): Promise<VolumeSubmitOutcome> {
    const checked = validateVolumeForm(values, this.subject, this.rules);
    if (!checked.ok) return { kind: "invalid", errors: checked.errors };
    this.submissions += 1;
    const { ticketId } = this.subject;
    const res = await this.api.correctVolume({
      ticketId, correctionId: this.id,
      newPoured: checked.value.newPouredTenths / 10, newReturned: checked.value.newReturnedTenths / 10,
      reasonCode: checked.value.reasonCode, dispatcher: checked.value.dispatcher,
    });
    if (res.ok) {
      this.applied = true;
      return { kind: "applied", pour: res.body };
    }
    // 409, or a 400 that names the ID (it was used for a tonnage correction): the first request changed nothing.
    if (res.status === 409 || (res.status === 400 && res.field === "correctionId")) {
      this.id = this.makeId();
      return { kind: "conflict", message: M.conflict(ticketId, res.message) };
    }
    if (res.status === 400) {
      const field = res.field ? SERVER_FIELD[res.field] : undefined;
      return field ? { kind: "invalid", errors: { [field]: res.message } } : { kind: "invalid", errors: {}, general: res.message };
    }
    if (res.status === 404) return { kind: "failed", message: M.notFound(ticketId, res.message) };
    return { kind: "failed", message: M.failed(ticketId, res.message) };
  }
}
