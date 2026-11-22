import { handleTicketStream } from "../../../../server/http/ticket-handlers";
import { withRoute } from "../../../../server/http/route-helpers";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Driver App ticket SSE stream. Holds Driver Presence while open (Req 32.3, 32.4). */
export const GET = withRoute(async (request) => handleTicketStream(request));
