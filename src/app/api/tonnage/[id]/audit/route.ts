import { handleTonnageAudit } from "../../../../../server/http/tonnage-handlers";
import { withRoute } from "../../../../../server/http/route-helpers";

export const dynamic = "force-dynamic";

interface Ctx {
  params: Promise<{ id: string }>;
}

/** Tonnage Audit Entries in ascending time order (Req 30.15, 30.16). */
export const GET = withRoute<Ctx>(async (_request, ctx) => handleTonnageAudit((await ctx.params).id));
