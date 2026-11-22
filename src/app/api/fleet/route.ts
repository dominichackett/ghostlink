import { handleFleet } from "../../../server/http/query-handlers";
import { withRoute } from "../../../server/http/route-helpers";

export const dynamic = "force-dynamic";

/** Fleet snapshot with last-seen and noContact (Req 21.1, 28.11). */
export const GET = withRoute(() => handleFleet());
