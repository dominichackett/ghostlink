import { handleConfig } from "../../../server/http/query-handlers";
import { withRoute } from "../../../server/http/route-helpers";

export const dynamic = "force-dynamic";

/** Public configuration subset for the Driver App and the Dashboard (Req 13.13, 15.14, 45.4, 48.3). */
export const GET = withRoute(() => handleConfig());
