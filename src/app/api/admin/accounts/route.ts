import { handleCreateAccount, handleListAccounts, withAdminRoute } from "../../../../server/http/admin-handlers";
export const dynamic = "force-dynamic";
/** List accounts (Req 25.1). */
export const GET = withAdminRoute((request) => handleListAccounts(request));
/** Create an account. The response carries the Temporary Password once (Req 25.3). */
export const POST = withAdminRoute((request) => handleCreateAccount(request));
