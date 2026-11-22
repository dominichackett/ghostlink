import { handleTonnageCorrection } from "../../../../../server/http/tonnage-handlers";
import { withRoute } from "../../../../../server/http/route-helpers";

export const dynamic = "force-dynamic";

interface Ctx {
  params: Promise<{ id: string }>;
}

/** Apply a Tonnage Correction (Req 30.14, 30.16). */
export const POST = withRoute<Ctx>(async (request, ctx) => handleTonnageCorrection(request, (await ctx.params).id));
