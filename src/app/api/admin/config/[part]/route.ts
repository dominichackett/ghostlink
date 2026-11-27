import { handleConfigChange, withAdminRoute } from "../../../../../server/http/admin-handlers";
export const dynamic = "force-dynamic";
interface Ctx {
  params: Promise<{ part: string }>;
}
/** Create an entity of a table part. The new key is the `key` field of the body (Req 12.4). */
export const POST = withAdminRoute<Ctx>(async (request, ctx) =>
  handleConfigChange(request, { part: (await ctx.params).part, action: "create" }));
/** Update a singleton part, such as `hydration` or `map` (Req 12.4). */
export const PUT = withAdminRoute<Ctx>(async (request, ctx) =>
  handleConfigChange(request, { part: (await ctx.params).part, action: "update" }));
