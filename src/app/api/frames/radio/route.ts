import { handleIngest } from "../../../../server/http/frames-handlers";
import { withRoute } from "../../../../server/http/route-helpers";

export const dynamic = "force-dynamic";

/** Ingest a frame decoded by the dashboard, Channel RADIO. 202 `{buffered:true}` while MySQL is down (Req 6.9, 14.17, 27.9). */
export const POST = withRoute((request) => handleIngest(request, "RADIO"));
