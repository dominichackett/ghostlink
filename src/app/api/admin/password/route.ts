import { handlePasswordChange, withAdminRoute } from "../../../../server/http/admin-handlers";
export const dynamic = "force-dynamic";
/** Change the own password (Req 9.10, 12.2, 25.12). */
export const POST = withAdminRoute((request) => handlePasswordChange(request));
