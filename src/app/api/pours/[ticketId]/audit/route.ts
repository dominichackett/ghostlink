import { handleVolumeAudit } from "../../../../../server/http/pour-handlers";
import { withRoute } from "../../../../../server/http/route-helpers";

export const dynamic = "force-dynamic";

interface Ctx {
  params: Promise<{ ticketId: string }>;
}

/** Volume Audit Entries of a ticket, ascending time (Req 40.3). */
export const GET = withRoute<Ctx>(async (_request, ctx) => handleVolumeAudit((await ctx.params).ticketId));
