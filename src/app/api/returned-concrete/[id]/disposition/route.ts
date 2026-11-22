import { handleSetDisposition } from "../../../../../server/http/pour-handlers";
import { withRoute } from "../../../../../server/http/route-helpers";

export const dynamic = "force-dynamic";

interface Ctx {
  params: Promise<{ id: string }>;
}

/** Set the Disposition of a Returned Concrete Record (Req 40.6). */
export const PATCH = withRoute<Ctx>(async (request, ctx) => handleSetDisposition(request, (await ctx.params).id));
