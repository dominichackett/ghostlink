import { handleListAlerts } from "../../../server/http/query-handlers";
import { withRoute } from "../../../server/http/route-helpers";

export const dynamic = "force-dynamic";

/** Alerts with acknowledgement state (Req 21.6). */
export const GET = withRoute((request) => handleListAlerts(request));
