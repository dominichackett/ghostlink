import { handleResetPassword, withAdminRoute } from "../../../../../../server/http/admin-handlers";
export const dynamic = "force-dynamic";
interface Ctx {
  params: Promise<{ username: string }>;
}
/** Reset a password. The response carries the Temporary Password once (Req 25.6). */
export const POST = withAdminRoute<Ctx>(async (request, ctx) => handleResetPassword(request, (await ctx.params).username));
