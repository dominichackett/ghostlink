import { handleCancelTicket } from "../../../../../server/http/ticket-handlers";
import { withRoute } from "../../../../../server/http/route-helpers";

export const dynamic = "force-dynamic";

interface Ctx {
  params: Promise<{ ticketId: string }>;
}

/** Cancel, new revision (Req 34.3). */
export const POST = withRoute<Ctx>(async (_request, ctx) => handleCancelTicket((await ctx.params).ticketId));
