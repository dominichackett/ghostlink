import { probeDatabase } from "../../../server/db/health";

export const dynamic = "force-dynamic";

/**
 * Server and MySQL status. Always 200, so the Driver App sees the server as reachable (Req 14.19, 14.20, 20.2, 20.3).
 * `config` names the Config Source and Configuration Version of the active configuration (ghostlink-admin-maps Req 3.10).
 * It is null only before the services are built.
 */
export async function GET() {
  const services = globalThis.__ghostlink;
  const db = (await probeDatabase(services?.pool)) === "available" ? "ok" : "unavailable";
  const source = services?.config.source();
  const config = source ? { source, version: services!.config.version() } : null;
  return Response.json({ server: "ok", db, config });
}
