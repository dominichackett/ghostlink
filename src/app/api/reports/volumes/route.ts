import { handleVolumeReport } from "../../../../server/http/pour-handlers";
import { withRoute } from "../../../../server/http/route-helpers";

export const dynamic = "force-dynamic";

/** Daily volume sums per plant and customer with Site Demurrage (Req 40.7). */
export const GET = withRoute(async (request) => handleVolumeReport(request));
