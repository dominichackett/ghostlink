import { createServer } from "node:http";
import { parseTrustedProxies, stampTrustedHeaders } from "./src/server/http/trusted-headers";
import { parse } from "node:url";
import next from "next";
import { WebSocketServer, type WebSocket } from "ws";
import { initServices, type Services } from "./src/server/container";
import { connectWithRetry, createPool } from "./src/server/db/pool";
import { wireDatabase } from "./src/server/wire-database";
import { defaultTileRoutes, handleStaticRoutes } from "./src/server/static-tiles";
import { defaultWorkletDir, handleWorkletRoute } from "./src/server/static-worklets";
import { bindSocket, MAX_CLIENT_MESSAGE_BYTES } from "./src/server/sync/transport";

const dev = process.env.NODE_ENV !== "production";
const port = Number(process.env.PORT ?? 3000);
const hostname = process.env.HOST ?? "0.0.0.0";
const WS_PING_MS = 30_000;

let stopping = false;

/**
 * Builds the pool from environment variables, the repo, ingest, scheduler and sync hub, and connects in the
 * background with backoff. Migrations run once on first connect, then the scheduler starts (Req 14.1, 14.5,
 * 14.12, 14.15, 14.17). The server listens whether or not MySQL is reachable. Returns a function that stops
 * the retry loop and closes the pool.
 */
function startDatabase(services: Services): () => void {
  const config = services.config.get();
  let pool: ReturnType<typeof createPool> | undefined;
  try {
    pool = createPool(config.db);
  } catch (error) {
    // Missing MYSQL_* variables. Serve with the database unavailable (Req 14.15).
    console.error("MySQL is not configured, running without a database.", error instanceof Error ? error.message : error);
  }
  if (pool) {
    const p = pool;
    // First connect: migrations, then the database configuration (seeded from the Seed File on an empty database) is
    // loaded and activated, then the schedulers start (ghostlink-admin-maps Req 1.5, 3.1).
    wireDatabase(services, p);
    void (async () => {
      while (!stopping) {
        try {
          await connectWithRetry(p, services.config.get().db, () => services.notifyPoolConnected(), {
            onRetry: (e, attempt, delay) =>
              console.error(`MySQL connect attempt ${attempt} failed. Retrying in ${delay} ms.`, e instanceof Error ? e.message : e),
          });
          return;
        } catch (error) {
          console.error("MySQL is unreachable. Retrying in 30 s.", error instanceof Error ? error.message : error);
          await new Promise((r) => setTimeout(r, 30_000).unref());
        }
      }
    })();
  }
  return () => {
    stopping = true;
    void pool?.end().catch(() => undefined);
  };
}

async function main(): Promise<void> {
  const app = next({ dev, hostname, port });
  const handle = app.getRequestHandler();
  await app.prepare();
  // getUpgradeHandler() requires prepare() to have completed.
  const handleUpgrade = app.getUpgradeHandler();

  // Container is built without MySQL, with the configuration snapshot or the Seed File (ghostlink-admin-maps Req 3.4).
  // The pool calls notifyPoolConnected() on first connect, which runs migrations, activates the database
  // configuration and starts schedulers (Req 14.15, 14.17).
  const services = await initServices();
  const stopDb = startDatabase(services);

  const tileRoutes = defaultTileRoutes();
  const workletDir = defaultWorkletDir();
  // Proxies whose forwarded headers are believed. Read once. A bad entry is logged and skipped (proxy-origin-check Req 2.5).
  const trustedProxies = parseTrustedProxies(process.env.GHOSTLINK_TRUSTED_PROXIES, (entry, reason) =>
    console.error(`GHOSTLINK_TRUSTED_PROXIES: ignoring entry "${entry}": ${reason}.`),
  );
  const server = createServer((req, res) => {
    // The Admin API trusts these internal headers for the audit address, the origin host and the cookie `Secure` flag,
    // so a client value is never passed on. They come from the socket, or from forwarded headers only when the socket
    // peer is a trusted proxy (ghostlink-admin-maps Req 9.4, 9.15, 9.21; proxy-origin-check Req 2.1-2.4).
    stampTrustedHeaders(req, trustedProxies);
    // Tileset and production /styleguide 404 are answered before Next.js (Req 47.1, 47.2, 50.11).
    if (handleStaticRoutes(req, res, { production: !dev, routes: tileRoutes })) return;
    // AFSK worklet bundles from .cache/worklets (npm run worklets).
    if (handleWorkletRoute(req, res, workletDir)) return;
    void handle(req, res, parse(req.url ?? "/", true));
  });

  // Real-time sync over WebSocket (Req 7.1, 7.2). noServer: upgrades are routed manually.
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_CLIENT_MESSAGE_BYTES });
  const alive = new WeakSet<WebSocket>();
  wss.on("connection", (ws) => {
    ws.on("error", () => undefined);
    alive.add(ws);
    ws.on("pong", () => alive.add(ws));
    const hub = services.sync;
    if (!hub) {
      ws.close(1013, "Sync is not ready."); // try again later
      return;
    }
    bindSocket(hub, ws).catch(() => ws.close());
  });
  // Terminate sockets that miss a ping so half-open connections do not leak (Req 7.4).
  const pinger = setInterval(() => {
    for (const ws of wss.clients) {
      if (!alive.has(ws)) {
        ws.terminate();
        continue;
      }
      alive.delete(ws);
      ws.ping();
    }
  }, WS_PING_MS);
  pinger.unref();

  server.on("upgrade", (req, socket, head) => {
    const { pathname } = parse(req.url ?? "/");
    if (pathname === "/ws") {
      wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
    } else if (dev) {
      // Leave Next.js HMR (/_next/webpack-hmr) upgrades to Next.js.
      void handleUpgrade(req, socket, head);
    }
  });

  // Listen regardless of MySQL state (Req 14.15).
  server.listen(port, hostname, () => {
    console.log(`GhostLink listening on http://${hostname}:${port} (${dev ? "dev" : "production"})`);
  });

  const stop = () => {
    stopping = true;
    clearInterval(pinger);
    stopDb();
    services.shutdown();
    for (const ws of wss.clients) ws.terminate();
    wss.close();
    server.close(() => process.exit(0));
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
