import { handleAudit, withAdminRoute } from "../../../../server/http/admin-handlers";
export const dynamic = "force-dynamic";
/** Configuration Audit Entries, newest first, filtered and paged (Req 11.5, 12.5). */
export const GET = withAdminRoute((request) => handleAudit(request));
