/**
 * Ticket ACK rule for `0xC1` frames (task 14.4, Req 31.6, 32.12-32.14, 32.17, 32.20, 32.21). Runs inside the ingest
 * transaction after the common step, which already stored the frame, updated `last_seen_at` and queued the `ack`
 * event (per-Channel ACK count). `last_status` is never touched. Events are collected and published after commit.
 */
import type { ParsedFrame } from "../../protocol/frame";
import { StatusCode } from "../../protocol/types";
import type { AgentContext, CommonStepResult } from "./crew-agent";

export type AckRejectReason = "UNKNOWN_TICKET" | "WRONG_CALL_SIGN" | "STALE_REVISION" | "FUTURE_REVISION";

export async function applyTicketAck(f: ParsedFrame, ctx: AgentContext, step: CommonStepResult): Promise<void> {
  if (f.body.status !== StatusCode.TICKET_ACK) return;
  const { repo, events } = ctx;
  const { ticketId, revision } = f.body.payload;
  const callSign = f.header.callSign;

  const reject = async (reason: AckRejectReason): Promise<void> => {
    await repo.insertEventLog({
      kind: "ACK_REJECTED", at: ctx.receivedAt,
      detail: { reason, ticketId, revision, callSign, frameId: step.frameId, channel: ctx.channel },
    }); // ticket left unchanged (Req 32.14)
  };

  const t = await repo.lockTicketLatest(ticketId);
  if (!t) return reject("UNKNOWN_TICKET");
  if (t.callSign !== callSign) return reject("WRONG_CALL_SIGN");
  if (revision < t.revision) return reject("STALE_REVISION");
  if (revision > t.revision) return reject("FUTURE_REVISION");

  // A second ACK for a delivered revision (for example the other Channel) keeps the first time and Channel.
  if (t.deliveryState === "DELIVERED") return;

  // PENDING, or UNDELIVERED on a late ACK (Req 32.13, 32.17).
  const patch = {
    deliveryState: "DELIVERED" as const, ackedAt: ctx.receivedAt, ackChannel: ctx.channel, nextRetryAt: null,
  };
  await repo.updateTicket(ticketId, t.revision, patch);
  let status = t.ticketStatus;
  if (await repo.setTicketStatusForward(ticketId, "ACKNOWLEDGED")) status = "ACKNOWLEDGED"; // CREATED or SENT only (Req 31.6)
  events.push({ type: "ticket", ticketId, ticketStatus: status, delivered: true });
}
