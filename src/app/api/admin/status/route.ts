import { handleStatus, withAdminRoute } from "../../../../server/http/admin-handlers";
export const dynamic = "force-dynamic";
/** Whether an account exists, the caller's session and CSRF Token, and whether MySQL is up (Req 12.1). */
export const GET = withAdminRoute((request) => handleStatus(request));
