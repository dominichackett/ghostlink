import { handleListPours } from "../../../server/http/pour-handlers";
import { withRoute } from "../../../server/http/route-helpers";

export const dynamic = "force-dynamic";

/** List Pour Records (Req 40.1). */
export const GET = withRoute(async (request) => handleListPours(request));
