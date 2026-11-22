import { handleResendTicket } from "../../../../../server/http/ticket-handlers";
import { withRoute } from "../../../../../server/http/route-helpers";

export const dynamic = "force-dynamic";

interface Ctx {
  params: Promise<{ ticketId: string }>;
}

/** Resend an UNDELIVERED ticket, 202 (Req 34.7). */
export const POST = withRoute<Ctx>(async (_request, ctx) => handleResendTicket((await ctx.params).ticketId));
