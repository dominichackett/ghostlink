import { errorResponse, getServices, withRoute } from "../../../server/http/route-helpers";
import { handleTransmitStation } from "../../../server/sync/transport";

export const dynamic = "force-dynamic";

/** Enables or disables the calling dashboard client as the Transmit Station (Req 32.8). */
export const PUT = withRoute((request) => {
  const hub = getServices().sync;
  if (!hub) return errorResponse(503, "Sync is not ready. Retry when the server has started.");
  return handleTransmitStation(request, hub);
});
