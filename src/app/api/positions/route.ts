import { handlePositions } from "../../../server/http/query-handlers";
import { withRoute } from "../../../server/http/route-helpers";

export const dynamic = "force-dynamic";

/** Position history, newest first (Req 28.10, 28.12). */
export const GET = withRoute((request) => handlePositions(request));
