import { handleSignIn, handleSignOut, withAdminRoute } from "../../../../server/http/admin-handlers";
export const dynamic = "force-dynamic";
/** Sign in (Req 9.1-9.4, 12.2). */
export const POST = withAdminRoute((request) => handleSignIn(request));
/** Sign out (Req 9.9, 12.2). */
export const DELETE = withAdminRoute((request) => handleSignOut(request));
