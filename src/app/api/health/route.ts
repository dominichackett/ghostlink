import { probeDatabase } from "../../../server/db/health";

export const dynamic = "force-dynamic";

/** Server and MySQL status. Always 200, so the Driver App sees the server as reachable (Req 14.19, 14.20, 20.2, 20.3). */
export async function GET() {
  const pool = globalThis.__ghostlink?.pool;
  const db = (await probeDatabase(pool)) === "available" ? "ok" : "unavailable";
  return Response.json({ server: "ok", db });
}
