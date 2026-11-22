import { handleGetPour } from "../../../../server/http/pour-handlers";
import { withRoute } from "../../../../server/http/route-helpers";

export const dynamic = "force-dynamic";

interface Ctx {
  params: Promise<{ ticketId: string }>;
}

/** One Pour Record (Req 40.2). */
export const GET = withRoute<Ctx>(async (_request, ctx) => handleGetPour((await ctx.params).ticketId));
