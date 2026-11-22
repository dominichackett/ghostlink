import { handleCreateTicket, handleListTickets } from "../../../server/http/ticket-handlers";
import { withRoute } from "../../../server/http/route-helpers";

export const dynamic = "force-dynamic";

/** Latest revision of each ticket, batch time descending (Req 34.4, 34.5). */
export const GET = withRoute(async (request) => handleListTickets(request));

/** Create a ticket, revision 1 (Req 34.1). */
export const POST = withRoute(async (request) => handleCreateTicket(request));
