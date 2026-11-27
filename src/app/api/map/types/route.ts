import { getMapTypes } from "../../../../server/map/map-types";

export const dynamic = "force-dynamic";

/**
 * Map types the server can offer. Needs no Admin Session, because the Dashboard reads it
 * (ghostlink-admin-maps Req 15.9, 16.3). The satellite type is `available: false` with a reason
 * while the tileset is missing, so this answers 200 in every case.
 */
export async function GET() {
  return Response.json(await getMapTypes());
}
