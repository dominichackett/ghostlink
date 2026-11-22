import { handleGetTicket, handleUpdateTicket } from "../../../../server/http/ticket-handlers";
import { withRoute } from "../../../../server/http/route-helpers";

export const dynamic = "force-dynamic";

interface Ctx {
  params: Promise<{ ticketId: string }>;
}

/** Latest revision, history, attempts and Pour Record (Req 34.6). */
export const GET = withRoute<Ctx>(async (_request, ctx) => handleGetTicket((await ctx.params).ticketId));

/** Update, new revision (Req 34.2). */
export const PUT = withRoute<Ctx>(async (request, ctx) => handleUpdateTicket(request, (await ctx.params).ticketId));
