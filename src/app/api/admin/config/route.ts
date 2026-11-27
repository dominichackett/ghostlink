import { handleConfigView, withAdminRoute } from "../../../../server/http/admin-handlers";
export const dynamic = "force-dynamic";
/** Every part with Bootstrap Settings, Retired flags and reference counts (Req 12.3). */
export const GET = withAdminRoute((request) => handleConfigView(request));
