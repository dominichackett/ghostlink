import { describe, expect, it } from "vitest";
import type { SystemConfig } from "../../config/config-schema";
import { SYSTEM_ACTOR, type Actor } from "../../src/server/config/actor";
import type { ChangeOp } from "../../src/server/config/config-changes";
import type { ConfigRepo, ConfigRepoTransaction } from "../../src/server/config/config-repo";
import type { SeedResult } from "../../src/server/config/config-seed";
import {
  CHANGE_ERROR_STATUS, ConfigService, isDatabaseUnavailable, toReferenceOp,
  type ChangeOutcome, type ConfigServiceOptions,
} from "../../src/server/config/config-service";
import { MemoryConfigRepo } from "../../src/server/config/memory-config-repo";
import { testConfig } from "../fixtures/test-config";

/** The seed of these tests is the Fixture Configuration, not the live Seed File (Req 14.7). */
const fixtureSeed = async (): Promise<SeedResult> => ({ ok: true, config: structuredClone(testConfig) });

const alice: Actor = { kind: "ACCOUNT", accountId: 1, username: "alice", remoteAddr: "10.0.0.5" };
const bob: Actor = { kind: "ACCOUNT", accountId: 2, username: "bob" };

interface Setup {
  repo: MemoryConfigRepo;
  svc: ConfigService;
  events: Array<{ kind: string; detail?: unknown }>;
  seeds: { calls: number };
}

function setup(over: Partial<ConfigServiceOptions> = {}, repo = new MemoryConfigRepo()): Setup & { repo: MemoryConfigRepo } {
  const events: Setup["events"] = [];
  const seeds = { calls: 0 };
  const svc = new ConfigService({
    repo,
    bootstrap: structuredClone(testConfig.db),
    seedSource: async () => {
      seeds.calls += 1;
      return fixtureSeed();
    },
    logEvent: (e) => { events.push({ kind: e.kind, detail: e.detail }); },
    ...over,
  });
  return { repo, svc, events, seeds };
}

async function seeded(over: Partial<ConfigServiceOptions> = {}): Promise<Setup & { config: SystemConfig }> {
  const s = setup(over);
  const r = await s.svc.loadOrSeed();
  if (!r.ok) throw new Error(r.message);
  return { ...s, config: r.config };
}

const hydration = (maxConcreteAgeMin: number): ChangeOp =>
  ({ part: "hydration", action: "update", key: "1", value: { maxConcreteAgeMin, warningThresholdMin: 30 } });

function expectFail<K extends string>(o: ChangeOutcome, kind: K): Extract<ChangeOutcome, { kind: K }> {
  expect(o.ok).toBe(false);
  if (o.ok) throw new Error("expected a rejected change");
  expect(o.kind).toBe(kind);
  return o as Extract<ChangeOutcome, { kind: K }>;
}

/** A repo whose transactions can be made to fail at one step, to test rollback. */
class FailingRepo implements ConfigRepo {
  failOn: "markSeeded" | "setVersion" | "connect" | undefined;
  constructor(readonly inner: MemoryConfigRepo) {}
  readMeta = () => this.inner.readMeta();
  readHaulUnitCutoverAt = () => this.inner.readHaulUnitCutoverAt();
  readRows = () => this.inner.readRows();
  readAudit = () => this.inner.readAudit();
  transaction<T>(fn: (tx: ConfigRepoTransaction) => Promise<T>): Promise<T> {
    if (this.failOn === "connect") return Promise.reject(Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" }));
    return this.inner.transaction((tx) => fn(this.wrap(tx)));
  }
  private wrap(tx: ConfigRepoTransaction): ConfigRepoTransaction {
    const fail = this.failOn;
    return {
      lockMeta: () => tx.lockMeta(),
      readRows: () => tx.readRows(),
      writeRows: (d) => tx.writeRows(d),
      appendAudit: (e) => tx.appendAudit(e),
      countReferences: (k, key) => tx.countReferences(k, key),
      setVersion: async (v) => { if (fail === "setVersion") throw new Error("disk full"); await tx.setVersion(v); },
      markSeeded: async () => { if (fail === "markSeeded") throw new Error("disk full"); await tx.markSeeded(); },
    };
  }
}

describe("ConfigService.loadOrSeed (Req 1.5-1.8)", () => {
  it("seeds an empty database once: every part, version 1, one SEED audit entry by system", async () => {
    const { repo, svc, seeds } = setup();
    const first = await svc.loadOrSeed();
    expect(first).toMatchObject({ ok: true, version: 1, seeded: true });
    const second = await svc.loadOrSeed();
    expect(second).toMatchObject({ ok: true, version: 1, seeded: false });
    expect(seeds.calls).toBe(1);

    const meta = await repo.readMeta();
    expect(meta).toMatchObject({ seeded: true, version: 1 });
    const audit = await repo.readAudit();
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ action: "SEED", actorKind: "SYSTEM", actorName: "system", version: 1 });
    if (first.ok && second.ok) expect(second.config).toEqual(first.config);
  });

  it("ignores the Seed File once seeded: a stored change survives another loadOrSeed", async () => {
    const { svc } = await seeded();
    expect((await svc.change(hydration(120), alice, 1)).ok).toBe(true);
    const again = await svc.loadOrSeed();
    expect(again.ok && again.config.hydration.maxConcreteAgeMin).toBe(120);
    expect(again.ok && again.version).toBe(2);
  });

  it("an invalid Seed File writes nothing", async () => {
    const { repo, svc } = setup({ seedSource: async () => ({ ok: false, errors: ["tickets.fragmentSizeBytes must be an integer from 16 to 248"] }) });
    const r = await svc.loadOrSeed();
    expect(r).toMatchObject({ ok: false, kind: "SEED_INVALID", status: 422 });
    expect(await repo.readRows()).toBeUndefined();
    expect((await repo.readMeta()).seeded).toBe(false);
  });

  it("rolls back a failed seeding, logs it, and retries on the next call (Req 1.7)", async () => {
    const failing = new FailingRepo(new MemoryConfigRepo());
    const { svc, events } = setup({}, failing as unknown as MemoryConfigRepo);
    failing.failOn = "markSeeded";
    const r = await svc.loadOrSeed();
    expect(r).toMatchObject({ ok: false, kind: "SEED_FAILED" });
    expect(events.map((e) => e.kind)).toContain("CONFIG_SEED_FAILED");
    expect(await failing.readRows()).toBeUndefined();
    expect(await failing.readAudit()).toHaveLength(0);
    expect((await failing.readMeta()).seeded).toBe(false);

    failing.failOn = undefined;
    expect(await svc.loadOrSeed()).toMatchObject({ ok: true, seeded: true, version: 1 });
  });

  it("reports an unreachable database as DATABASE_UNAVAILABLE", async () => {
    const failing = new FailingRepo(new MemoryConfigRepo());
    const { svc } = setup({}, failing as unknown as MemoryConfigRepo);
    failing.failOn = "connect";
    expect(await svc.loadOrSeed()).toMatchObject({ ok: false, status: 503, kind: "DATABASE_UNAVAILABLE" });
  });
});

describe("ConfigService.change", () => {
  it("applies a valid change: version +1, audit entry with actor, new config returned and onCommit called", async () => {
    const commits: number[] = [];
    const { svc, repo } = await seeded({ onCommit: (_c, v) => { commits.push(v); } });
    const out = await svc.change(hydration(120), alice, 1);
    expect(out).toMatchObject({ ok: true, status: 200, version: 2, changed: true });
    if (out.ok) expect(out.config.hydration.maxConcreteAgeMin).toBe(120);
    expect(commits).toEqual([2]);
    const audit = (await repo.readAudit()).at(-1)!;
    expect(audit).toMatchObject({
      version: 2, part: "hydration", action: "UPDATE", actorKind: "ACCOUNT", actorAccountId: 1, actorName: "alice", remoteAddr: "10.0.0.5",
    });
    expect(audit.oldValue).toMatchObject({ maxConcreteAgeMin: 90 });
    expect(audit.newValue).toMatchObject({ maxConcreteAgeMin: 120 });
  });

  it("conflict at a stale base version: 409 with current version, last actor and time, nothing written (Req 4.7)", async () => {
    const { svc, repo } = await seeded();
    await svc.change(hydration(120), alice, 1);
    const rowsBefore = await repo.readRows();
    const out = expectFail(await svc.change(hydration(150), bob, 1), "CONFLICT");
    expect(out.status).toBe(409);
    expect(out.currentVersion).toBe(2);
    expect(out.lastActor).toBe("alice");
    expect(out.lastAt).toMatch(/^\d{4}-\d{2}-\d{2}T.*Z$/);
    expect(out.message).toContain("version 2");
    expect(await repo.readRows()).toEqual(rowsBefore);
    expect((await repo.readMeta()).version).toBe(2);
  });

  it("a no-op change returns 200, keeps the version and writes no audit entry (Req 4.8)", async () => {
    const { svc, repo } = await seeded();
    const out = await svc.change(hydration(90), alice, 1);
    expect(out).toMatchObject({ ok: true, status: 200, version: 1, changed: false });
    expect((await repo.readMeta()).version).toBe(1);
    expect(await repo.readAudit()).toHaveLength(1);
  });

  it("rolls back and logs CONFIG_CHANGE_REJECTED on a validation failure (Req 4.3, 4.11)", async () => {
    const { svc, repo, events } = await seeded();
    const rowsBefore = await repo.readRows();
    const op: ChangeOp = { part: "sites", action: "create", key: "P_FAR", value: { name: "Far", lat: 95, lon: -61.3 } };
    const out = expectFail(await svc.change(op, alice, 1), "INVALID");
    expect(out.status).toBe(422);
    expect(out.errors.length).toBeGreaterThan(0);
    expect(out.errors[0]).toMatchObject({ part: "sites", entity: "P_FAR" });
    expect(out.errors.some((e) => e.field.startsWith("savedSites.P_FAR"))).toBe(true);
    expect(await repo.readRows()).toEqual(rowsBefore);
    expect((await repo.readMeta()).version).toBe(1);
    expect(await repo.readAudit()).toHaveLength(1);
    const logged = events.find((e) => e.kind === "CONFIG_CHANGE_REJECTED");
    expect(logged?.detail).toMatchObject({ actor: "alice", part: "sites", key: "P_FAR" });
  });

  it("rolls back every write when the transaction fails part way (Req 4.5)", async () => {
    const failing = new FailingRepo(new MemoryConfigRepo());
    const { svc } = setup({}, failing as unknown as MemoryConfigRepo);
    await svc.loadOrSeed();
    const rowsBefore = await failing.readRows();
    failing.failOn = "setVersion";
    await expect(svc.change(hydration(120), alice, 1)).rejects.toThrow("disk full");
    expect(await failing.readRows()).toEqual(rowsBefore);
    expect((await failing.readMeta()).version).toBe(1);
    expect(await failing.readAudit()).toHaveLength(1);
  });

  it("reports an unreachable database as 503", async () => {
    const failing = new FailingRepo(new MemoryConfigRepo());
    const { svc } = setup({}, failing as unknown as MemoryConfigRepo);
    await svc.loadOrSeed();
    failing.failOn = "connect";
    expectFail(await svc.change(hydration(120), alice, 1), "DATABASE_UNAVAILABLE");
  });

  it("reports a closed mysql2 pool (plain Error, no code) as 503 DATABASE_UNAVAILABLE", async () => {
    const closed = new Error("Pool is closed.");
    for (const thrown of [closed, new Error("Failed query: begin", { cause: closed })]) {
      const stub = { transaction: () => Promise.reject(thrown) } as unknown as MemoryConfigRepo;
      const { svc } = setup({}, stub);
      const outcome = await svc.change(hydration(120), alice, 1);
      expect(outcome).toMatchObject({ ok: false, status: 503, kind: "DATABASE_UNAVAILABLE" });
    }
    expect(isDatabaseUnavailable(new Error("Pool is closed."))).toBe(true);
    expect(isDatabaseUnavailable(new Error("disk full"))).toBe(false);
  });

  it("refuses a change on an unseeded database and a bad base version", async () => {
    const { svc } = setup();
    expectFail(await svc.change(hydration(120), alice, 0), "NOT_SEEDED");
    expectFail(await svc.change(hydration(120), alice, -1), "BAD_REQUEST");
    expectFail(await svc.change(hydration(120), alice, 1.5), "BAD_REQUEST");
  });

  it("maps every ChangeError code to one HTTP status in one table", async () => {
    const { svc } = await seeded();
    const unknown = expectFail(await svc.change({ part: "nope" as never, action: "update", key: "1", value: {} }, alice, 1), "CHANGE_ERROR");
    expect([unknown.code, unknown.status]).toEqual(["UNKNOWN_PART", CHANGE_ERROR_STATUS.UNKNOWN_PART]);
    const missing = expectFail(await svc.change({ part: "callSigns", action: "update", key: "NOPE-1", value: { vehicleClass: "DUMP_TRUCK" } }, alice, 1), "CHANGE_ERROR");
    expect([missing.code, missing.status]).toEqual(["NOT_FOUND", 404]);
    const dup = expectFail(await svc.change({ part: "callSigns", action: "create", key: "TD-01", value: { vehicleClass: "DUMP_TRUCK" } }, alice, 1), "CHANGE_ERROR");
    expect([dup.code, dup.status]).toEqual(["ALREADY_EXISTS", 409]);
    const unsupported = expectFail(await svc.change({ part: "hydration", action: "delete", key: "1" }, alice, 1), "CHANGE_ERROR");
    expect([unsupported.code, unsupported.status]).toEqual(["UNSUPPORTED", 422]);
    const bad = expectFail(await svc.change({ part: "hydration", action: "update", key: "1", value: "x" }, alice, 1), "CHANGE_ERROR");
    expect([bad.code, bad.status]).toEqual(["BAD_VALUE", 422]);
  });
});

describe("ConfigService reference rules (Req 5.10-5.13, 6.2-6.5, 7.2)", () => {
  it("blocks a delete of a referenced call sign with per-table counts, and changes nothing", async () => {
    const { svc, repo } = await seeded();
    repo.addReference({ table: "trucks", callSign: "TD-01" });
    repo.addReference({ table: "frames", callSign: "TD-01" });
    repo.addReference({ table: "frames", callSign: "TD-01" });
    const out = expectFail(await svc.change({ part: "callSigns", action: "delete", key: "TD-01" }, alice, 1), "REFERENCE");
    expect(out).toMatchObject({ status: 409, code: "CALL_SIGN_REFERENCED" });
    expect(out.message).toContain("frames (2)");
    expect(out.counts).toMatchObject({ frames: 2, trucks: 1 });
    expect((await repo.readMeta()).version).toBe(1);
    expect((await repo.readRows())!.callSigns.map((c) => c.callSign)).toContain("TD-01");
  });

  it("deletes an unreferenced call sign", async () => {
    const { svc } = await seeded();
    const out = await svc.change({ part: "callSigns", action: "delete", key: "TM-02" }, alice, 1);
    expect(out).toMatchObject({ ok: true, version: 2 });
    if (out.ok) expect(Object.keys(out.config.callSigns)).not.toContain("TM-02");
  });

  it("asks for confirmation to retire a call sign with an open ticket, then retires when confirmed", async () => {
    const { svc, repo } = await seeded();
    repo.addReference({ table: "tickets", callSign: "TM-01", open: true });
    const ask = expectFail(await svc.change({ part: "callSigns", action: "retire", key: "TM-01" }, alice, 1), "CONFIRM_REQUIRED");
    expect(ask.message).toContain("1 open ticket");
    expect((await repo.readMeta()).version).toBe(1);
    const done = await svc.change({ part: "callSigns", action: "retire", key: "TM-01", confirmed: true }, alice, 1);
    expect(done).toMatchObject({ ok: true, version: 2, changed: true });
  });

  it("blocks a vehicle class change while the call sign has an open ticket (update compares stored and new value)", async () => {
    const { svc, repo } = await seeded();
    repo.addReference({ table: "tickets", callSign: "TD-01", open: true });
    const op: ChangeOp = { part: "callSigns", action: "update", key: "TD-01", value: { vehicleClass: "READY_MIX" } };
    expect(expectFail(await svc.change(op, alice, 1), "REFERENCE")).toMatchObject({ status: 409, code: "CALL_SIGN_OPEN_WORK" });
    // The same class again is not a vehicle class change, so no counts are needed.
    const same: ChangeOp = { part: "callSigns", action: "update", key: "TD-01", value: { vehicleClass: "DUMP_TRUCK", nominalTons: 22 } };
    expect(await svc.change(same, alice, 1)).toMatchObject({ ok: true, version: 2 });
  });

  it("blocks removal of a vehicle class that call signs use, naming them", async () => {
    const { svc } = await seeded();
    const out = expectFail(await svc.change({ part: "vehicleClasses", action: "delete", key: "DUMP_TRUCK" }, alice, 1), "REFERENCE");
    expect(out.code).toBe("VEHICLE_CLASS_REFERENCED");
    expect(out.message).toContain("TD-01");
  });

  it("refuses to add or remove a Protocol Site and to change its kind, but allows editing its name", async () => {
    const { svc } = await seeded();
    const site = { name: "Block Plant", lat: 10.65, lon: -61.4 };
    expect(expectFail(await svc.change({ part: "sites", action: "create", key: "BLOCK_PLANT", value: site }, alice, 1), "REFERENCE").code).toBe("PROTOCOL_SITE_FIXED");
    expect(expectFail(await svc.change({ part: "sites", action: "delete", key: "BLOCK_PLANT" }, alice, 1), "REFERENCE").code).toBe("PROTOCOL_SITE_FIXED");
    const kind = expectFail(await svc.change({ part: "sites", action: "update", key: "BLOCK_PLANT", value: { ...site, kind: "QUARRY" } }, alice, 1), "REFERENCE");
    expect([kind.status, kind.code]).toEqual([422, "PROTOCOL_SITE_FIXED"]);
    const rename = await svc.change({ part: "sites", action: "update", key: "BLOCK_PLANT", value: { ...site, name: "Block Plant East" } }, alice, 1);
    expect(rename).toMatchObject({ ok: true, version: 2 });
  });

  it("creates a Saved Pour Site, then refuses a duplicate code and a name that differs only by case (Req 6.4, 6.5)", async () => {
    const { svc } = await seeded();
    const make = (name: string) => ({ name, lat: 10.5, lon: -61.3 });
    expect(await svc.change({ part: "sites", action: "create", key: "P_ONE", value: make("Chaguanas Pour") }, alice, 1)).toMatchObject({ ok: true, version: 2 });
    expect(expectFail(await svc.change({ part: "sites", action: "create", key: "P_ONE", value: make("Another") }, alice, 2), "REFERENCE").code).toBe("SITE_CODE_TAKEN");
    expect(expectFail(await svc.change({ part: "sites", action: "create", key: "P_TWO", value: make("CHAGUANAS pour") }, alice, 2), "REFERENCE").code).toBe("SITE_NAME_TAKEN");
  });
});

describe("retire then list (Req 5.7, 5.9, 7.3)", () => {
  it("keeps a retired call sign in the config with its flag, records RETIRE, and restore clears it", async () => {
    const { svc, repo } = await seeded();
    const retired = await svc.change({ part: "callSigns", action: "retire", key: "TM-02" }, alice, 1);
    expect(retired).toMatchObject({ ok: true, version: 2 });
    const stored = await svc.loadOrSeed();
    expect(stored.ok && stored.config.callSigns["TM-02"]).toMatchObject({ vehicleClass: "READY_MIX", retired: true });
    expect((await repo.readRows())!.callSigns.find((c) => c.callSign === "TM-02")).toMatchObject({ retired: true });
    expect((await repo.readAudit()).at(-1)).toMatchObject({ action: "RETIRE", entityKey: "TM-02" });

    const restored = await svc.change({ part: "callSigns", action: "restore", key: "TM-02" }, alice, 2);
    expect(restored).toMatchObject({ ok: true, version: 3 });
    const after = await svc.loadOrSeed();
    expect(after.ok && after.config.callSigns["TM-02"].retired).toBeUndefined();
  });

  it("retiring a retired call sign is a no-op", async () => {
    const { svc } = await seeded();
    await svc.change({ part: "callSigns", action: "retire", key: "TM-02" }, alice, 1);
    expect(await svc.change({ part: "callSigns", action: "retire", key: "TM-02" }, alice, 2)).toMatchObject({ ok: true, version: 2, changed: false });
  });
});

describe("ConfigService.listAudit (Req 11.5)", () => {
  it("filters by part, entity, actor and date, and pages newest first", async () => {
    let t = Date.parse("2026-03-01T10:00:00Z");
    const { svc } = await seeded({ now: () => new Date((t += 60_000)) });
    await svc.change(hydration(100), alice, 1);
    await svc.change({ part: "callSigns", action: "retire", key: "TM-02" }, bob, 2);
    await svc.change(hydration(110), alice, 3);

    const all = await svc.listAudit();
    expect(all.entries.map((e) => e.version)).toEqual([4, 3, 2, 1]);
    expect((await svc.listAudit({ part: "hydration" })).entries).toHaveLength(2);
    expect((await svc.listAudit({ entity: "TM-02" })).entries).toHaveLength(1);
    expect((await svc.listAudit({ actor: "ALICE" })).entries.map((e) => e.version)).toEqual([4, 2]);
    expect((await svc.listAudit({ from: all.entries[1].at, to: all.entries[0].at })).entries).toHaveLength(2);

    const p1 = await svc.listAudit({ limit: 3 });
    expect(p1.entries).toHaveLength(3);
    expect(p1.nextCursor).not.toBeNull();
    const p2 = await svc.listAudit({ limit: 3, cursor: p1.nextCursor! });
    expect(p2.entries.map((e) => e.version)).toEqual([1]);
    expect(p2.nextCursor).toBeNull();
    expect((await svc.listAudit({ limit: 100_000 })).entries).toHaveLength(4);
  });

  it("records the SYSTEM actor for seeding", async () => {
    const { svc } = await seeded();
    const [seed] = (await svc.listAudit({ actor: SYSTEM_ACTOR.username })).entries;
    expect(seed.action).toBe("SEED");
  });
});

describe("helpers", () => {
  it("toReferenceOp fills `changed` from the stored entity", async () => {
    const { config } = await seeded();
    const vc = (value: unknown): ChangeOp => ({ part: "callSigns", action: "update", key: "TD-01", value });
    expect(toReferenceOp(config, vc({ vehicleClass: "READY_MIX" }))?.changed).toEqual(["vehicleClass"]);
    expect(toReferenceOp(config, vc({ vehicleClass: "DUMP_TRUCK" }))?.changed).toEqual([]);
    expect(toReferenceOp(config, vc({ callSign: "OTHER", vehicleClass: "DUMP_TRUCK" }))?.changed).toEqual(["code"]);
    expect(toReferenceOp(config, { part: "vehicleClasses", action: "update", key: "DUMP_TRUCK", value: { kind: "READY_MIX" } })?.changed).toEqual(["kind"]);
    expect(toReferenceOp(config, { part: "sites", action: "update", key: "BLOCK_PLANT", value: { kind: "QUARRY" } })).toMatchObject({ part: "sites", changed: ["kind"] });
    expect(toReferenceOp(config, { part: "sites", action: "delete", key: "P_X" })?.part).toBe("savedSites");
    expect(toReferenceOp(config, { part: "returnReasons", action: "update", key: "3", value: { code: 9 } })?.changed).toEqual(["code"]);
    expect(toReferenceOp(config, hydration(100))).toBeUndefined();
  });

  it("isDatabaseUnavailable sees connection codes, also inside `cause`", () => {
    expect(isDatabaseUnavailable(Object.assign(new Error("x"), { code: "ECONNREFUSED" }))).toBe(true);
    expect(isDatabaseUnavailable(new Error("query failed", { cause: { code: "PROTOCOL_CONNECTION_LOST" } }))).toBe(true);
    expect(isDatabaseUnavailable(new Error("syntax"))).toBe(false);
    expect(isDatabaseUnavailable(undefined)).toBe(false);
  });
});
