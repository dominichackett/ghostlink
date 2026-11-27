import { handleConfigChange, withAdminRoute } from "../../../../../../../server/http/admin-handlers";
export const dynamic = "force-dynamic";
interface Ctx {
  params: Promise<{ part: string; key: string }>;
}
/** Retire a call sign or return reason (Req 5.7, 7.3, 12.4). */
export const POST = withAdminRoute<Ctx>(async (request, ctx) => {
  const { part, key } = await ctx.params;
  return handleConfigChange(request, { part, key, action: "retire" });
});
