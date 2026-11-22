// Pour entry store (Req 35.13, 35.14). The confirmed Volume Poured, Volume Returned, Return Reason Code and Signee
// Name are kept per Ticket ID in the IndexedDB store `pourEntries`, so a later POUR_COMPLETE tap prefills them and
// sends them again as a new frame (new Sequence Number and current timestamp, both set by the Frame Assembler).
// No React.

import { ReturnReason } from "../protocol/return-reasons";
import type { PourCompletePayload } from "../protocol/types";
import { defaultReturned, effectiveReasonCode } from "./pour-validation";
import type { Outbox } from "./outbox";

export interface PourPrefill {
  pouredTenths: number;
  returnedTenths: number;
  reasonCode: number;
  signee: string;
  /** True when the values come from a persisted entry (Req 35.14). */
  persisted: boolean;
}

/**
 * Values the Pour Complete Entry Screen opens with: the persisted entry when one exists (Req 35.14), else the ticket
 * volume as Volume Poured, the default Volume Returned, reason `NONE` and no signee (Req 35.3).
 * `ticketTenths` is null when no ticket exists.
 */
export function pourPrefill(entry: PourCompletePayload | null | undefined, ticketTenths: number | null): PourPrefill {
  if (entry) {
    return {
      pouredTenths: entry.pouredTenths,
      returnedTenths: entry.returnedTenths,
      reasonCode: entry.reasonCode,
      signee: entry.signee,
      persisted: true,
    };
  }
  const poured = ticketTenths ?? 0;
  return {
    pouredTenths: poured,
    returnedTenths: ticketTenths === null ? 0 : defaultReturned(ticketTenths, poured),
    reasonCode: ReturnReason.NONE,
    signee: "",
    persisted: false,
  };
}

export class PourEntryStore {
  constructor(private readonly deps: { outbox: Pick<Outbox, "putPourEntry" | "getPourEntry"> }) {}

  /**
   * Persists the confirmed entry under its Ticket ID, with the reason forced to `NONE` when nothing was returned
   * (Req 35.7, 35.8). Resolves once written, so the caller can queue the frame afterwards (Req 35.13).
   * Ticket ID 0 (no ticket) is not stored (Req 35.15).
   */
  async save(entry: PourCompletePayload): Promise<PourCompletePayload> {
    const stored: PourCompletePayload = {
      ticketId: entry.ticketId,
      revision: entry.revision,
      pouredTenths: entry.pouredTenths,
      returnedTenths: entry.returnedTenths,
      reasonCode: effectiveReasonCode(entry.returnedTenths, entry.reasonCode),
      signee: entry.signee,
    };
    if (entry.ticketId !== 0) await this.deps.outbox.putPourEntry(entry.ticketId, stored);
    return stored;
  }

  /** The persisted entry for a Ticket ID, or null (Req 35.14). */
  async get(ticketId: number): Promise<PourCompletePayload | null> {
    if (ticketId === 0) return null;
    return (await this.deps.outbox.getPourEntry<PourCompletePayload>(ticketId)) ?? null;
  }

  /** Prefill for the Pour Complete Entry Screen (Req 35.3, 35.14). */
  async prefill(ticketId: number, ticketTenths: number | null): Promise<PourPrefill> {
    return pourPrefill(await this.get(ticketId), ticketTenths);
  }
}
