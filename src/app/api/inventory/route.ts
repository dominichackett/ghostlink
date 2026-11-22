import { handleInventory } from "../../../server/http/query-handlers";
import { withRoute } from "../../../server/http/route-helpers";

export const dynamic = "force-dynamic";

/** Inventory level per aggregate per plant (Req 21.5). */
export const GET = withRoute(() => handleInventory());
