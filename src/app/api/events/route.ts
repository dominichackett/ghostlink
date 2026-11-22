import { createSseResponse } from "../../../server/sync/transport";
import { errorResponse, getServices, withRoute } from "../../../server/http/route-helpers";

export const dynamic = "force-dynamic";

/** SSE fallback for `/ws`: hello, snapshot, then the same messages (Req 7.1, 7.3, 7.4). */
export const GET = withRoute((request) => {
  const hub = getServices().sync;
  if (!hub) return errorResponse(503, "Sync is not ready. Retry when the server has started.");
  return createSseResponse(hub, { signal: request.signal });
});
