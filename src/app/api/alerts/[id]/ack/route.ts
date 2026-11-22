import { handleAckAlert } from "../../../../../server/http/query-handlers";
import { withRoute } from "../../../../../server/http/route-helpers";

export const dynamic = "force-dynamic";

interface Ctx {
  params: Promise<{ id: string }>;
}

/** Acknowledge an alert (Req 8.5, 30.18). */
export const POST = withRoute<Ctx>(async (request, ctx) => handleAckAlert(request, (await ctx.params).id));
