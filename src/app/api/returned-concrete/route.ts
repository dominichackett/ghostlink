import { handleListReturnedConcrete } from "../../../server/http/pour-handlers";
import { withRoute } from "../../../server/http/route-helpers";

export const dynamic = "force-dynamic";

/** List Returned Concrete Records (Req 40.5). */
export const GET = withRoute(async (request) => handleListReturnedConcrete(request));
