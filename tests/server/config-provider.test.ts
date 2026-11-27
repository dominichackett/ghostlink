import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SystemConfig } from "../../config/config-schema";
import { GET as healthGet } from "../../src/app/api/health/route";
import { SYSTEM_ACTOR } from "../../src/server/config/actor";
import type { ChangeOp } from "../../src/server/config/config-changes";
import { seedConfig } from "../../src/server/config/config-seed";
import { defaultSnapshotPath, readSnapshot, writeSnapshot } from "../../src/server/config/config-snapshot";
import { MemoryConfigRepo } from "../../src/server/config/memory-config-repo";
import { ConfigProvider, type ConfigEvent } from "../../src/server/config-provider";
import { initServices, resetServices } from "../../src/server/container";
import { InMemoryRepo } from "../../src/server/db/memory-repo";
import { handleConfig } from "../../src/server/http/query-handlers";
import type { ServerMessage } from "../../src/server/sync/messages";

const seedResult = await seedConfig();
if (!seedResult.ok) throw new Error("Seed File is invalid");
const seed: SystemConfig = seedResult.config;
const variant = (tolerance: number): SystemConfig => {
  const c = structuredClone(seed);
  c.pour.volumeToleranceM3 = tolerance;
  return c;
};
const hydration = (maxConcreteAgeMin: number): ChangeOp =>
  ({ part: "hydration", action: "update", key: "1", value: { maxConcreteAgeMin, warningThresholdMin: 30 } });

let dir: string;
let snap: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "ghostlink-snap-"));
  snap = path.join(dir, "nested", "config-snapshot.json");
});
afterEach(async () => {
  resetServices();
  await rm(dir, { recursive: true, force: true });
});

describe("config snapshot file (Req 3.4, 3.7)", () => {
  it("round-trips a configuration and leaves no temporary file", async () => {
    await writeSnapshot(snap, { version: 7, config: variant(1.5) });
    const r = await readSnapshot(snap);
    expect(r.ok && r.version).toBe(7);
    expect(r.ok && r.config.pour.volumeToleranceM3).toBe(1.5);
    expect(await readdir(path.dirname(snap))).toEqual(["config-snapshot.json"]);
    expect(JSON.parse(await readFile(snap, "utf8")).config.derived).toBeUndefined();
  });

  it("reports a missing file as MISSING and a broken or invalid one as INVALID", async () => {
    expect(await readSnapshot(snap)).toMatchObject({ ok: false, reason: "MISSING" });
    await writeSnapshot(snap, { version: 1, config: seed });
    await writeFile(snap, "{ not json");
    expect(await readSnapshot(snap)).toMatchObject({ ok: false, reason: "INVALID" });
    const bad = variant(-1);
    await writeFile(snap, JSON.stringify({ version: 2, config: bad }));
    const r = await readSnapshot(snap);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.errors.join(" ")).toContain("pour.volumeToleranceM3");
    await writeFile(snap, JSON.stringify({ version: 0, config: seed }));
    expect(await readSnapshot(snap)).toMatchObject({ ok: false, reason: "INVALID" });
  });

  it("retries a rename that Windows refuses while the target is open", async () => {
    await writeSnapshot(snap, { version: 1, config: seed });
    let calls = 0;
    const { rename } = await import("node:fs/promises");
    await writeSnapshot(snap, { version: 2, config: seed }, {
      renameDelayMs: 1,
      renameImpl: async (from, to) => {
        calls += 1;
        if (calls < 3) throw Object.assign(new Error("busy"), { code: "EPERM" });
        await rename(from, to);
      },
    });
    expect(calls).toBe(3);
    expect(await readSnapshot(snap)).toMatchObject({ ok: true, version: 2 });
  });

  it("keeps the previous snapshot and removes the temporary file when the rename keeps failing", async () => {
    await writeSnapshot(snap, { version: 1, config: seed });
    await expect(writeSnapshot(snap, { version: 2, config: seed }, {
      renameAttempts: 3, renameDelayMs: 1,
      renameImpl: async () => { throw Object.assign(new Error("denied"), { code: "EACCES" }); },
    })).rejects.toThrow("denied");
    expect(await readSnapshot(snap)).toMatchObject({ ok: true, version: 1 });
    expect(await readdir(path.dirname(snap))).toEqual(["config-snapshot.json"]);
  });

  it("takes the path from GHOSTLINK_CONFIG_SNAPSHOT, else .cache/config-snapshot.json", () => {
    expect(defaultSnapshotPath({})).toBe(path.resolve(".cache", "config-snapshot.json"));
    expect(defaultSnapshotPath({ GHOSTLINK_CONFIG_SNAPSHOT: snap })).toBe(path.resolve(snap));
  });
});

describe("ConfigProvider sources (Req 3.1, 3.4, 3.5, 3.6)", () => {
  const provider = (events: ConfigEvent[] = []) =>
    new ConfigProvider({ snapshotPath: snap, loader: async () => seed, onEvent: (e) => void events.push(e) });

  it("starts from the Seed File when there is no snapshot", async () => {
    const events: ConfigEvent[] = [];
    const p = provider(events);
    await p.start();
    expect([p.source(), p.version()]).toEqual(["SEED_FILE", 0]);
    expect(events.map((e) => e.type)).toEqual(["CONFIG_ACTIVATED"]);
    expect(events[0]!.details).toEqual({ source: "SEED_FILE", version: 0 });
  });

  it("writes the snapshot on a database activation, and the next start uses it (database, snapshot, seed file)", async () => {
    const first = provider();
    await first.start();
    expect(await first.activate(variant(2), 4, "DATABASE")).toBe(true);
    await first.flush();
    expect(await readSnapshot(snap)).toMatchObject({ ok: true, version: 4 });

    const second = provider();
    const cfg = await second.start();
    expect([second.source(), second.version()]).toEqual(["SNAPSHOT", 4]);
    expect(cfg.pour.volumeToleranceM3).toBe(2);

    await writeFile(snap, JSON.stringify({ version: 5, config: variant(-3) }));
    const events: ConfigEvent[] = [];
    const third = provider(events);
    await third.start();
    expect([third.source(), third.version()]).toEqual(["SEED_FILE", 0]);
    expect(events.map((e) => e.type)).toEqual(["CONFIG_RELOAD_FAILED", "CONFIG_ACTIVATED"]);
  });

  it("takes the Bootstrap Settings from the Seed File even when the snapshot has others", async () => {
    const old = structuredClone(seed);
    old.db.poolSize = seed.db.poolSize + 7;
    await writeSnapshot(snap, { version: 3, config: old });
    const p = provider();
    expect((await p.start()).db).toEqual(seed.db);
  });

  it("keeps the previous config on a failed activation, and ignores an older database version", async () => {
    const p = provider();
    await p.start();
    await p.activate(variant(1), 5, "DATABASE");
    const active = p.get();
    expect(await p.activate(variant(-1), 6, "DATABASE")).toBe(false);
    expect(p.get()).toBe(active);
    expect(p.lastFailure()?.message).toContain("pour.volumeToleranceM3");
    expect(await p.activate(variant(3), 4, "DATABASE")).toBe(false);
    expect([p.version(), p.get().pour.volumeToleranceM3]).toEqual([5, 1]);
    expect(await p.activate(variant(3), 6, "DATABASE")).toBe(true);
    expect(p.lastFailure()).toBeUndefined();
  });

  it("does not let reload() replace a snapshot or database configuration with the Seed File", async () => {
    await writeSnapshot(snap, { version: 9, config: variant(4) });
    const p = provider();
    await p.start();
    expect(await p.reload()).toBe(false);
    expect([p.source(), p.version(), p.get().pour.volumeToleranceM3]).toEqual(["SNAPSHOT", 9, 4]);
  });

  it("notifies subscribers after the swap and keeps going when one throws", async () => {
    const p = provider();
    await p.start();
    const seen: Array<[number, string]> = [];
    p.subscribe(() => { throw new Error("bad subscriber"); });
    p.subscribe((c) => void seen.push([c.version, p.get().pour.volumeToleranceM3 === 2 ? "new" : "old"]));
    await p.activate(variant(2), 2, "DATABASE");
    expect(seen).toEqual([[2, "new"]]);
  });
});

describe("container: database configuration, health and sync (Req 1.5, 3.1, 3.10, 13.3, 13.4)", () => {
  async function wire(configRepo = new MemoryConfigRepo()) {
    const calls: string[] = [];
    const services = await initServices({
      configOptions: { loader: async () => seed, snapshotPath: snap },
      runMigrations: () => void calls.push("migrations"),
      startSchedulers: () => void calls.push("schedulers"),
    });
    const repo = new InMemoryRepo();
    services.registerIngest({ repo, probe: async () => {}, log: () => {} });
    services.registerConfig(configRepo);
    services.registerSync({ log: () => {} });
    services.config.subscribe((c) => void calls.push(`config ${c.source} ${c.version}`));
    return { services, calls, repo, configRepo };
  }

  it("runs migrations, then seeds and activates the database configuration, then the schedulers", async () => {
    const { services, calls, configRepo } = await wire();
    expect(services.config.source()).toBe("SEED_FILE");
    expect(await (await healthGet()).json()).toMatchObject({ config: { source: "SEED_FILE", version: 0 } });

    await services.notifyPoolConnected();
    expect(calls).toEqual(["migrations", "config DATABASE 1", "schedulers"]);
    expect((await configRepo.readMeta()).seeded).toBe(true);
    expect(await (await healthGet()).json()).toMatchObject({ server: "ok", config: { source: "DATABASE", version: 1 } });
    expect(await handleConfig().json()).toMatchObject({ source: "DATABASE", version: 1 });
    await services.config.flush();
    expect(await readSnapshot(snap)).toMatchObject({ ok: true, version: 1 });
  });

  it("broadcasts a config message after a committed change and puts the version in the snapshot", async () => {
    const { services } = await wire();
    await services.notifyPoolConnected();
    const messages: ServerMessage[] = [];
    await services.sync!.attach({ send: (m) => void messages.push(m) });
    expect(messages.find((m) => m.type === "snapshot")).toMatchObject({ configVersion: 1 });

    const out = await services.configService!.change(hydration(120), SYSTEM_ACTOR, 1);
    expect(out.ok).toBe(true);
    await services.sync!.flush();
    expect(messages.filter((m) => m.type === "config")).toEqual([{ type: "config", version: 2 }]);
    expect(services.config.version()).toBe(2);
    expect(services.config.get().hydration.maxConcreteAgeMin).toBe(120);
  });

  it("keeps the active configuration and serves when the database configuration cannot be loaded", async () => {
    const down = new MemoryConfigRepo();
    down.readMeta = async () => { throw Object.assign(new Error("refused"), { code: "ECONNREFUSED" }); };
    const { services, calls, repo } = await wire(down);
    await services.notifyPoolConnected();
    expect(calls).toEqual(["migrations", "schedulers"]);
    expect(services.config.source()).toBe("SEED_FILE");
    expect(services.config.lastFailure()?.message).toContain("unavailable");
    expect((await repo.listEventLog("CONFIG_RELOAD_FAILED")).length).toBe(1);
  });
});
