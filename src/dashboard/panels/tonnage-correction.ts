// Haul volume correction session of the dialog (Req 30.4, 30.7, 30.9, 30.14, 30.19). Plain TypeScript with no browser
// dependency, so Node tests drive it directly.
//
// The Correction ID is made when the session starts, which is when the dialog opens, and every retry of the same
// dialog sends it again. A repeat of a submission the server already applied therefore returns the first result and
// changes nothing (Req 30.7). A 409 means the ID was first recorded for another entry: the first request changed
// nothing, so the session takes a new ID and the next press of APPLY sends that one (Req 30.19).
import { parseHaulVolumeTenths, validateEntry, type HaulVolumeBoundsTenths } from "../../driver/haul-validation";
import type { Wire } from "../../server/sync/messages";
import { newCorrectionId } from "../correction-id";
import type { DashboardApi } from "./api";

/** Longest dispatcher name the server accepts (Req 30.9). */
export const MAX_DISPATCHER_CHARS = 64;

export interface CorrectionTarget {
  /** Haul Log entry id. */
  id: number;
  callSign: string;
  /** Current haul volume in tenths, when the dashboard holds the entry. */
  currentTenths: number | null;
  /** Haul Volume Bounds of the call sign's Vehicle Class. The server checks them again (Req 30.9). */
  bounds: HaulVolumeBoundsTenths;
}

export interface FieldErrors {
  tonnage?: string;
  dispatcher?: string;
}

/**
 * Text of the haul volume input to tenths. More than one decimal digit gives a non-integer, which `validateEntry` names as
 * "not a multiple of 0.1 yd³" instead of calling the text "not a number". Trailing zeros (`18.50`) are accepted.
 */
export function parseTonnageText(text: string): number {
  const t = text.trim();
  const m = /^(\d+)(?:\.(\d*))?$/.exec(t);
  if (!m) return Number.NaN;
  const frac = m[2] ?? "";
  if (frac.length <= 1) return parseHaulVolumeTenths(t);
  const rest = frac.slice(1);
  if (/^0+$/.test(rest)) return parseHaulVolumeTenths(`${m[1]}.${frac[0]}`);
  return Number(`${m[1]}${frac[0]}.${rest}`);
}

export function dispatcherMessage(name: string): string | null {
  const n = name.trim();
  if (n.length === 0) return "Dispatcher name is empty. Enter the name of the dispatcher who corrects the haul volume.";
  if (n.length > MAX_DISPATCHER_CHARS) {
    return `Dispatcher name has ${n.length} characters. Enter ${MAX_DISPATCHER_CHARS} characters or fewer.`;
  }
  return null;
}

export interface ValidInput {
  tenths: number;
  dispatcher: string;
}

/** Client-side checks that mirror the server, with one message per failed rule (Req 30.4, 30.9). */
export function validateCorrection(
  tonnageText: string, dispatcher: string, bounds: HaulVolumeBoundsTenths,
): { ok: true; value: ValidInput } | { ok: false; errors: FieldErrors } {
  const errors: FieldErrors = {};
  const tenths = parseTonnageText(tonnageText);
  const t = validateEntry(tenths, bounds);
  if (!t.ok) errors.tonnage = t.message;
  const d = dispatcherMessage(dispatcher);
  if (d) errors.dispatcher = d;
  if (errors.tonnage || errors.dispatcher) return { ok: false, errors };
  return { ok: true, value: { tenths, dispatcher: dispatcher.trim() } };
}

export type SubmitOutcome =
  | { kind: "applied"; entry: Wire }
  | { kind: "invalid"; errors: FieldErrors }
  /** 409: the Correction ID belongs to another entry. The session now holds a new ID (Req 30.19). */
  | { kind: "conflict"; message: string }
  /** The server was unreachable or failed. The same ID is sent on the next try. */
  | { kind: "failed"; message: string };

export class TonnageCorrectionSession {
  private id: string;
  private submissions = 0;
  private applied = false;

  constructor(
    readonly target: CorrectionTarget,
    private readonly api: DashboardApi,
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

  async submit(tonnageText: string, dispatcher: string): Promise<SubmitOutcome> {
    const checked = validateCorrection(tonnageText, dispatcher, this.target.bounds);
    if (!checked.ok) return { kind: "invalid", errors: checked.errors };
    this.submissions += 1;
    const res = await this.api.correctTonnage({
      tonnageLogId: this.target.id,
      correctionId: this.id,
      newTenths: checked.value.tenths,
      dispatcher: checked.value.dispatcher,
    });
    if (res.ok) {
      this.applied = true;
      return { kind: "applied", entry: res.body };
    }
    // 409, or a 400 that names the ID (it was used for a volume correction): the first request changed nothing.
    if (res.status === 409 || (res.status === 400 && res.field === "correctionId")) {
      this.id = this.makeId();
      return {
        kind: "conflict",
        message: `Haul entry ${this.target.id} was not corrected. ${res.message} Press APPLY to send the correction again with a new Correction ID.`,
      };
    }
    if (res.status === 400) {
      const field = res.field === "dispatcher" ? "dispatcher" : res.field === "newTenths" || res.field === "newTonnage" ? "tonnage" : null;
      if (field) return { kind: "invalid", errors: { [field]: res.message } };
    }
    if (res.status === 404) {
      return { kind: "failed", message: `Haul entry ${this.target.id} was not found. ${res.message} Close the dialog and check the entry.` };
    }
    return {
      kind: "failed",
      message: `Haul entry ${this.target.id} was not corrected. ${res.message} Press APPLY to retry. The same Correction ID is sent, so a repeat cannot apply twice.`,
    };
  }
}
