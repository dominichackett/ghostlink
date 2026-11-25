// Disposition submission of the RETURNED tab dialog (task 20.9; Req 37.5, 37.6). Plain TypeScript with no browser
// dependency, so Node tests drive it directly.
//
// Validation runs the rules of the server: `isSettableDisposition` and `dispatcherProblem` come from
// `disposition-rules.ts`, which both sides import. Only the messages are the dialog's own. The server stores the same
// Disposition again without harm (design, Returned concrete disposition), so a retry needs no Correction ID.
import { returnedMessages as M } from "../../copy/terms";
import {
  dispatcherProblem, isSettableDisposition, type SettableDisposition,
} from "../../server/agent/disposition-rules";
import { MAX_DISPATCHER_LENGTH } from "../../server/agent/volume-correction-rules";
import type { Wire } from "../../server/sync/messages";
import type { ReturnedApi } from "./api";

export interface DispositionSubject {
  id: number;
  ticketId: number;
}

export interface DispositionFormValues {
  /** `""` while nothing is chosen. */
  disposition: string;
  dispatcher: string;
}

export interface DispositionFieldErrors {
  disposition?: string;
  dispatcher?: string;
}

export type ValidDisposition = { disposition: SettableDisposition; dispatcher: string };

/** Client checks that mirror Requirement 37 criterion 6, one message per failed rule. */
export function validateDispositionForm(
  values: DispositionFormValues, subject: DispositionSubject,
): { ok: true; value: ValidDisposition } | { ok: false; errors: DispositionFieldErrors } {
  const errors: DispositionFieldErrors = {};
  const dispatcher = values.dispatcher.trim();
  if (!isSettableDisposition(values.disposition)) {
    errors.disposition = values.disposition === ""
      ? M.dispositionMissing(subject.ticketId)
      : M.dispositionInvalid(subject.ticketId, values.disposition);
  }
  const problem = dispatcherProblem(dispatcher);
  if (problem === "empty") errors.dispatcher = M.dispatcherEmpty();
  else if (problem === "long") errors.dispatcher = M.dispatcherLong(dispatcher.length, MAX_DISPATCHER_LENGTH);
  if (errors.disposition || errors.dispatcher) return { ok: false, errors };
  return { ok: true, value: { disposition: values.disposition as SettableDisposition, dispatcher } };
}

export type DispositionOutcome =
  | { kind: "applied"; record: Wire }
  | { kind: "invalid"; errors: DispositionFieldErrors; /** A 400 that names no field of the form. */ general?: string }
  /** The server was unreachable, did not know the record, or failed. */
  | { kind: "failed"; message: string };

const SERVER_FIELD: Record<string, keyof DispositionFieldErrors> = { disposition: "disposition", dispatcher: "dispatcher" };

export class DispositionSession {
  private submissions = 0;

  constructor(readonly subject: DispositionSubject, private readonly api: ReturnedApi) {}

  /** Number of requests sent so far. */
  get requests(): number {
    return this.submissions;
  }

  async submit(values: DispositionFormValues): Promise<DispositionOutcome> {
    const checked = validateDispositionForm(values, this.subject);
    if (!checked.ok) return { kind: "invalid", errors: checked.errors };
    this.submissions += 1;
    const { id, ticketId } = this.subject;
    const res = await this.api.setDisposition({ id, ...checked.value });
    if (res.ok) return { kind: "applied", record: res.body };
    if (res.status === 400) {
      const field = res.field ? SERVER_FIELD[res.field] : undefined;
      return field ? { kind: "invalid", errors: { [field]: res.message } } : { kind: "invalid", errors: {}, general: res.message };
    }
    if (res.status === 404) return { kind: "failed", message: M.notFound(ticketId, res.message) };
    return { kind: "failed", message: M.failed(ticketId, res.message) };
  }
}
