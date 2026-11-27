import { handleDeleteAccount, handleSetEnabled, withAdminRoute } from "../../../../../server/http/admin-handlers";
export const dynamic = "force-dynamic";
interface Ctx {
  params: Promise<{ username: string }>;
}
/** Enable or disable an account (Req 25.5). */
export const PUT = withAdminRoute<Ctx>(async (request, ctx) => handleSetEnabled(request, (await ctx.params).username));
/** Delete an account (Req 25.7). */
export const DELETE = withAdminRoute<Ctx>(async (request, ctx) => handleDeleteAccount(request, (await ctx.params).username));
