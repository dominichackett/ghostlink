import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import mysql from "mysql2/promise";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { SystemConfig } from "../../config/config-schema";
import { GET as configGet } from "../../src/app/api/config/route";
import { ConfigProvider } from "../../src/server/config-provider";
import { initServices, resetServices, type Services } from "../../src/server/container";
import type { Actor } from "../../src/server/config/actor";
import type { ConfigRepo, ConfigRepoTransaction } from "../../src/server/config/config-repo";
import { ConfigService } from "../../src/server/config/config-service";
import { readSnapshot } from "../../src/server/config/config-snapshot";
import { DrizzleConfigRepo } from "../../src/server/config/drizzle-config-repo";
import { connectWithRetry } from "../../src/server/db/pool";
import { runMigrations } from "../../src/server/db/migrate";
import { wireDatabase } from "../../src/server/wire-database";
import { testConfig as systemConfig } from "../fixtures/test-config";
import { createScratchDb } from "../server/mysql-scratch";

/** The seed for every provider in this file: the Fixture Configuration, never the live Seed File (Req 14.7). */
const fixtureLoader = async (): Promise<SystemConfig> => structuredClone(systemConfig);

/**
 * First connect with a real MySQL (ghostlink-admin-maps Req 1.5-1.8, 3.1, 3.2, 3.4, 3.6). Drives the production wiring:
 * `initServices`, `wireDatabase` (the function `server.ts` calls: registerMigrations, registerConfig with
 * `DrizzleConfigRepo.fromPool`, scheduler) and `connectWithRetry`, which calls `notifyPoolConnected`.
 * Skipped unless `MYSQL_TEST_URL` is set. Each scenario group uses its own scratch database, dropped afterwards.
 * Never point this at a real database. The snapshot goes to a temp folder, never to `.cache`.
 */

const url = process.env.MYSQL_TEST_URL;

const EXPECTED_TABLES = [
  "admin_accounts", "admin_sessions", "cfg_audit", "cfg_beacon", "cfg_call_signs", "cfg_hydration", "cfg_loading_sites",
  "cfg_low_stock", "cfg_map", "cfg_meta", "cfg_pour", "cfg_return_reasons", "cfg_server", "cfg_sites", "cfg_status_labels",
  "cfg_theme", "cfg_tickets", "cfg_transport", "cfg_vehicle_classes",
];
const HOST_ACTOR: Actor = { kind: "HOST_CLI", accountId: null, username: "host-cli" };
const BASE_TONS = systemConfig.vehicleClasses.DUMP_TRUCK.nominalTons;
const NEW_TONS = BASE_TONS + 2;

function openPool(uri: string): mysql.Pool {
  const pool = mysql.createPool({ uri, timezone: "Z", charset: "utf8mb4", connectionLimit: 4 });
  pool.pool.on("connection", (c) => { c.query("SET time_zone = '+00:00'"); });
  return pool;
}

async function tableNames(pool: mysql.Pool): Promise<string[]> {
  const [rows] = await pool.query("SELECT table_name AS name FROM information_schema.tables WHERE table_schema = DATABASE()");
  return (rows as { name: string }[]).map((r) => r.name);
}

async function countRows(pool: mysql.Pool, table: string): Promise<number> {
  const [rows] = await pool.query(`SELECT COUNT(*) AS n FROM \`${table}\``);
  return Number((rows as { n: number }[])[0]!.n);
}

/** Connects through the production path: `connectWithRetry` calls `notifyPoolConnected`. */
async function connect(services: Services, pool: mysql.Pool): Promise<void> {
  await connectWithRetry(pool, services.config.get().db, () => services.notifyPoolConnected());
}

describe.skipIf(!url)("config first connect against MySQL", () => {
  const scratch: { drop: () => Promise<void> }[] = [];
  const pools: mysql.Pool[] = [];
  let tmp: string;
  let mainUrl: string;
  const snapshot = (name: string) => path.join(tmp, name, "config-snapshot.json");
  const open = (uri: string) => { const p = openPool(uri); pools.push(p); return p; };

  beforeAll(async () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ghostlink-first-connect-"));
    const s = await createScratchDb(url!);
    scratch.push(s);
    mainUrl = s.url;
  }, 60_000);

  afterEach(() => resetServices());

  afterAll(async () => {
    resetServices();
    await Promise.all(pools.map((p) => p.end().catch(() => undefined)));
    for (const s of scratch) await s.drop();
    fs.rmSync(tmp, { recursive: true, force: true });
  }, 60_000);

  // The scenarios share one database and build on each other, so they stay in one describe and run in order.
  it("1. an empty database: migrations, seed, marker, activation as DATABASE version 1, snapshot written", async () => {
    const pool = open(mainUrl);
    expect(await tableNames(pool)).toEqual([]);
    const services = await initServices({ configOptions: { loader: fixtureLoader, snapshotPath: snapshot("a") } });
    expect(services.config.source()).toBe("SEED_FILE"); // before MySQL: the seed (here the fixture), no snapshot yet
    wireDatabase(services, pool);
    await connect(services, pool);

    const tables = await tableNames(pool);
    for (const t of EXPECTED_TABLES) expect(tables, t).toContain(t);

    const repo = DrizzleConfigRepo.fromPool(pool);
    expect(await repo.readMeta()).toMatchObject({ seeded: true, version: 1 });
    const audit = await repo.readAudit();
    expect(audit.filter((a) => a.action === "SEED")).toHaveLength(1);
    expect(audit[0]).toMatchObject({ actorKind: "SYSTEM", actorName: "system", version: 1 });

    expect(services.config.source()).toBe("DATABASE");
    expect(services.config.version()).toBe(1);
    const signs = Object.keys(services.config.get().callSigns);
    expect(signs).toContain("TD-03");
    expect(signs.sort()).toEqual(Object.keys(systemConfig.callSigns).sort());

    const snap = await readSnapshot(snapshot("a"));
    expect(snap.ok && snap.version).toBe(1);
    expect(snap.ok && Object.keys(snap.config.callSigns)).toContain("TD-03");
  }, 120_000);

  it("2. a committed change bumps the version by one, activates it and notifies subscribers once", async () => {
    const pool = open(mainUrl);
    const services = await initServices({ configOptions: { loader: fixtureLoader, snapshotPath: snapshot("b") } });
    wireDatabase(services, pool);
    await connect(services, pool);
    expect(services.config.version()).toBe(1);

    const seen: { version: number; source: string }[] = [];
    services.config.subscribe((c) => seen.push(c));
    const current = services.config.get().vehicleClasses.DUMP_TRUCK;
    const outcome = await services.configService!.change(
      { part: "vehicleClasses", action: "update", key: "DUMP_TRUCK", value: { ...current, nominalTons: NEW_TONS } },
      HOST_ACTOR,
      1,
    );
    expect(outcome).toMatchObject({ ok: true, version: 2, changed: true });
    expect(services.config.version()).toBe(2);
    expect(services.config.source()).toBe("DATABASE");
    expect(services.config.get().vehicleClasses.DUMP_TRUCK.nominalTons).toBe(NEW_TONS);
    expect(seen).toEqual([{ version: 2, source: "DATABASE" }]);
    expect((await DrizzleConfigRepo.fromPool(pool).readMeta()).version).toBe(2);
    const snap = await readSnapshot(snapshot("b"));
    expect(snap.ok && snap.version).toBe(2);
  }, 120_000);

  it("3. a restart does not reseed and activates the stored version with the change", async () => {
    resetServices();
    const pool = open(mainUrl);
    const services = await initServices({ configOptions: { loader: fixtureLoader, snapshotPath: snapshot("c") } });
    // Fresh snapshot path: the Seed File is active until MySQL answers, so the database must supply the change.
    expect(services.config.source()).toBe("SEED_FILE");
    expect(services.config.get().vehicleClasses.DUMP_TRUCK.nominalTons).toBe(BASE_TONS);
    wireDatabase(services, pool);
    await connect(services, pool);

    expect(services.config.source()).toBe("DATABASE");
    expect(services.config.version()).toBe(2);
    expect(services.config.get().vehicleClasses.DUMP_TRUCK.nominalTons).toBe(NEW_TONS);
    const repo = DrizzleConfigRepo.fromPool(pool);
    expect(await repo.readMeta()).toMatchObject({ seeded: true, version: 2 });
    const audit = await repo.readAudit();
    expect(audit.filter((a) => a.action === "SEED")).toHaveLength(1);
    expect(audit.map((a) => a.version)).toEqual([1, 2]);
    const snap = await readSnapshot(snapshot("c"));
    expect(snap.ok && snap.version).toBe(2);
  }, 120_000);

  it("4a. MySQL ends after activation: the provider keeps the configuration and /api/config answers", async () => {
    resetServices();
    const pool = open(mainUrl);
    const services = await initServices({ configOptions: { loader: fixtureLoader, snapshotPath: snapshot("d") } });
    wireDatabase(services, pool);
    await connect(services, pool);
    expect(services.config.version()).toBe(2);

    await pool.end(); // every later query fails with a closed-pool error
    const res = await configGet(new Request("http://x/api/config"), undefined);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ source: "DATABASE", version: 2 });
    expect(Object.keys(body.callSigns)).toContain("TD-03");
    expect(body.vehicleClasses.DUMP_TRUCK.nominalTons).toBe(NEW_TONS);

    const outcome = await services.configService!.change(
      { part: "vehicleClasses", action: "update", key: "DUMP_TRUCK", value: { ...services.config.get().vehicleClasses.DUMP_TRUCK, nominalTons: NEW_TONS + 1 } },
      HOST_ACTOR,
      2,
    );
    expect(outcome.ok).toBe(false);
    expect(outcome).toMatchObject({ status: 503, kind: "DATABASE_UNAVAILABLE" });
    expect(services.config.version()).toBe(2);
    expect(services.config.get().vehicleClasses.DUMP_TRUCK.nominalTons).toBe(NEW_TONS);
  }, 120_000);

  it("4b. a start while MySQL is unreachable serves the snapshot and reports SNAPSHOT with its version", async () => {
    resetServices();
    // Snapshot "c" was written by scenario 3 at version 2. Point the pool at a closed port.
    const dead = mysql.createPool({ host: "127.0.0.1", port: 1, user: "x", password: "x", database: "x", connectionLimit: 1 });
    pools.push(dead);
    const services = await initServices({ configOptions: { loader: fixtureLoader, snapshotPath: snapshot("c") } });
    wireDatabase(services, dead);
    // The migration step fails first, so the first-connect hook rejects and the configuration load never runs.
    await expect(services.notifyPoolConnected()).rejects.toBeTruthy();

    expect(services.config.source()).toBe("SNAPSHOT");
    expect(services.config.version()).toBe(2);
    const body = await (await configGet(new Request("http://x/api/config"), undefined)).json();
    expect(body).toMatchObject({ source: "SNAPSHOT", version: 2 });
    expect(body.vehicleClasses.DUMP_TRUCK.nominalTons).toBe(NEW_TONS);
    expect(Object.keys(body.callSigns)).toContain("TD-03");
  }, 120_000);

  it("5. seeding rolls back completely when it fails partway, and the next attempt seeds", async () => {
    const s = await createScratchDb(url!);
    scratch.push(s);
    const pool = open(s.url);
    await runMigrations(pool);
    const real = DrizzleConfigRepo.fromPool(pool);
    // Same repo, but the seeding transaction fails at the last step, after rows, audit entry and version are written.
    const failing: ConfigRepo = {
      readMeta: () => real.readMeta(),
      readHaulUnitCutoverAt: () => real.readHaulUnitCutoverAt(),
      readRows: () => real.readRows(),
      readAudit: () => real.readAudit(),
      transaction: (fn) =>
        real.transaction((tx) => {
          const wrapped: ConfigRepoTransaction = {
            lockMeta: () => tx.lockMeta(),
            readRows: () => tx.readRows(),
            writeRows: (d) => tx.writeRows(d),
            appendAudit: (e) => tx.appendAudit(e),
            setVersion: (v) => tx.setVersion(v),
            countReferences: (k, key) => tx.countReferences(k, key),
            markSeeded: async () => { throw new Error("simulated failure before commit"); },
          };
          return fn(wrapped);
        }),
    };
    const seedSource = () => new ConfigProvider({ snapshotPath: null, loader: fixtureLoader }).loadSeed(); // the Fixture Configuration
    const bootstrap = structuredClone(systemConfig.db);

    const first = await new ConfigService({ repo: failing, bootstrap, seedSource }).loadOrSeed();
    expect(first).toMatchObject({ ok: false, kind: "SEED_FAILED" });
    for (const t of ["cfg_call_signs", "cfg_vehicle_classes", "cfg_sites", "cfg_hydration", "cfg_audit"]) {
      expect(await countRows(pool, t), t).toBe(0);
    }
    expect(await real.readMeta()).toMatchObject({ seeded: false, version: 0 });

    const second = await new ConfigService({ repo: real, bootstrap, seedSource }).loadOrSeed();
    expect(second).toMatchObject({ ok: true, version: 1, seeded: true });
    expect(await real.readMeta()).toMatchObject({ seeded: true, version: 1 });
    expect(await countRows(pool, "cfg_audit")).toBe(1);
  }, 120_000);
});
