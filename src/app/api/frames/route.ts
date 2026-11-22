import { handleIngest, handleListFrames } from "../../../server/http/frames-handlers";
import { withRoute } from "../../../server/http/route-helpers";

export const dynamic = "force-dynamic";

/** Ingest one frame from the Driver App over HTTP, Channel INTERNET (Req 20.1, 20.4-20.9, 19.4). */
export const POST = withRoute((request) => handleIngest(request, "INTERNET"));

/** Frames newest first with Frame ID and Channel (Req 21.2, 21.3). */
export const GET = withRoute((request) => handleListFrames(request));
