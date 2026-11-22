import { handlePendingTickets } from "../../../../server/http/ticket-handlers";
import { withRoute } from "../../../../server/http/route-helpers";

export const dynamic = "force-dynamic";

/** Pending ticket poll. Records Driver Presence (Req 32.4). */
export const GET = withRoute(async (request) => handlePendingTickets(request));
