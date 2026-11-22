import { handleReports } from "../../../server/http/query-handlers";
import { withRoute } from "../../../server/http/route-helpers";

export const dynamic = "force-dynamic";

/** Demurrage, tonnage, Pour Records and Returned Concrete in an inclusive range (Req 21.4, 21.9). */
export const GET = withRoute((request) => handleReports(request));
