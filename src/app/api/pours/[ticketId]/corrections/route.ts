import { handleVolumeCorrection } from "../../../../../server/http/pour-handlers";
import { withRoute } from "../../../../../server/http/route-helpers";

export const dynamic = "force-dynamic";

interface Ctx {
  params: Promise<{ ticketId: string }>;
}

/** Apply a Volume Correction (Req 40.4, 38.2-38.7). */
export const POST = withRoute<Ctx>(async (request, ctx) => handleVolumeCorrection(request, (await ctx.params).ticketId));
