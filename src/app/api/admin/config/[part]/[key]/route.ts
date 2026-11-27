import { handleConfigChange, withAdminRoute } from "../../../../../../server/http/admin-handlers";
export const dynamic = "force-dynamic";
interface Ctx {
  params: Promise<{ part: string; key: string }>;
}
/** Update one entity of a table part (Req 12.4). */
export const PUT = withAdminRoute<Ctx>(async (request, ctx) => {
  const { part, key } = await ctx.params;
  return handleConfigChange(request, { part, key, action: "update" });
});
/** Remove one entity of a table part (Req 12.4). */
export const DELETE = withAdminRoute<Ctx>(async (request, ctx) => {
  const { part, key } = await ctx.params;
  return handleConfigChange(request, { part, key, action: "delete" });
});
