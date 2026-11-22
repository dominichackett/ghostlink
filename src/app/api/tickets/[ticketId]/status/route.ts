import { handleTicketStatus } from "../../../../../server/http/ticket-handlers";
import { withRoute } from "../../../../../server/http/route-helpers";

export const dynamic = "force-dynamic";

interface Ctx {
  params: Promise<{ ticketId: string }>;
}

/** Mark ARRIVED/POURING or COMPLETED (Req 34.8). */
export const PATCH = withRoute<Ctx>(async (request, ctx) => handleTicketStatus(request, (await ctx.params).ticketId));
