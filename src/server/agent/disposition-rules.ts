/**
 * Pure rules of a Disposition submission (Req 37.5, 37.6). No repo and no database import, so the dashboard dialog and
 * the server run the same code. `returned-concrete.ts` (task 9.22) applies them inside the transaction and re-exports them.
 */
import { MAX_DISPATCHER_LENGTH } from "./volume-correction-rules";

export const SETTABLE_DISPOSITIONS = ["REUSED", "WASTED", "CREDITED"] as const;
export type SettableDisposition = (typeof SETTABLE_DISPOSITIONS)[number];

export function isSettableDisposition(v: unknown): v is SettableDisposition {
  return typeof v === "string" && (SETTABLE_DISPOSITIONS as readonly string[]).includes(v);
}

/** Why a dispatcher name is refused, or undefined when it is 1 to 64 characters (Req 37.6). */
export function dispatcherProblem(name: unknown): "empty" | "long" | undefined {
  if (typeof name !== "string" || name.length < 1) return "empty";
  return name.length > MAX_DISPATCHER_LENGTH ? "long" : undefined;
}

/** Structural check of a disposition submission (Req 37.5, 37.6). Returns an error message or undefined. */
export function validateDisposition(i: { disposition: unknown; dispatcher: unknown }): string | undefined {
  if (!isSettableDisposition(i.disposition)) {
    return `Disposition must be one of ${SETTABLE_DISPOSITIONS.join(", ")}.`;
  }
  if (dispatcherProblem(i.dispatcher) !== undefined) {
    return `Dispatcher name must be 1 to ${MAX_DISPATCHER_LENGTH} characters.`;
  }
  return undefined;
}
