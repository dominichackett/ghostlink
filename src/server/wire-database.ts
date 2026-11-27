import type { Pool } from "mysql2/promise";
import type { Services } from "./container";
import { DrizzleConfigRepo } from "./config/drizzle-config-repo";
import { DrizzleRepo } from "./db/drizzle-repo";
import { runMigrations } from "./db/migrate";
import { DrizzleAccountRepo } from "./admin/drizzle-account-repo";
import { startSessionCleanup, type SessionCleanup } from "./admin/session-cleanup";
import { Scheduler } from "./scheduler";

/**
 * Registers everything that depends on the MySQL pool: ingest, the first-connect migrations, the database
 * configuration, the scheduler, sync and ticket delivery. Nothing connects here. The caller connects the pool and calls
 * `services.notifyPoolConnected()`, which runs migrations, then loads (or seeds) and activates the configuration, then
 * starts the schedulers (Req 14.1, 14.5, 14.17; ghostlink-admin-maps Req 1.5, 3.1).
 * `server.ts` and the first-connect integration test both call this, so the test exercises the production wiring.
 */
export function wireDatabase(services: Services, pool: Pool): void {
  services.registerPool(pool);
  const repo = DrizzleRepo.fromPool(pool);
  services.registerIngest({ repo });
  services.registerMigrations(() => runMigrations(pool));
  services.registerConfig(DrizzleConfigRepo.fromPool(pool));
  const scheduler = new Scheduler({
    repo,
    config: services.config,
    publish: (events) => services.publishEvents(events),
    radioBuffer: services.radioBuffer,
    log: (m, e) => console.error(m, e ?? ""),
  });
  // Expired admin sessions are deleted at scheduler start and every 10 minutes (ghostlink-admin-maps Req 9.12).
  const accountRepo = DrizzleAccountRepo.fromPool(pool);
  let cleanup: SessionCleanup | undefined;
  scheduler.onStart(() => {
    cleanup?.stop();
    cleanup = startSessionCleanup(accountRepo, undefined, { log: (m, e) => console.error(m, e ?? "") });
  });
  scheduler.onStop(() => {
    cleanup?.stop();
    cleanup = undefined;
  });
  services.registerScheduler(scheduler);
  services.registerSync();
  services.registerTicketDelivery(); // ticket delivery and retry (Req 32), restores retries on scheduler start
}
