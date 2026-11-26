import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { SystemConfig } from "../../config/config-schema";
import { systemConfig } from "../../config/system-config";
import {
  applyChange,
  ChangeError,
  entityValue,
  SINGLETON_KEY,
  type ChangeAudit,
  type ChangeOp,
  type ConfigPart,
} from "../../src/server/config/config-changes";
import { diffRows, isEmptyDiff, SINGLETON_PARTS } from "../../src/server/config/config-repo";
import { toRows } from "../../src/server/config/config-rows";
import { MemoryConfigRepo } from "../../src/server/config/memory-config-repo";

const base = systemConfig as SystemConfig;
const RUNS = { numRuns: 200 };
const AT = new Date(Date.UTC(2025, 0, 1));

const freshClone = (): SystemConfig => structuredClone(base);

/** Every entity of `cfg` as an `[part, key]` pair, singletons included. */
function targets(cfg: SystemConfig): Array<[ConfigPart, string]> {
  const out: Array<[ConfigPart, string]> = [];
  for (const k of Object.keys(cfg.vehicleClasses)) out.push(["vehicleClasses", k]);
  for (const k of Object.keys(cfg.callSigns)) out.push(["callSigns", k]);
  for (const k of Object.keys(cfg.sites)) out.push(["sites", k]);
  for (const k of Object.keys(cfg.savedSites)) out.push(["sites", k]);
  for (const k of Object.keys(cfg.loadingSites)) out.push(["loadingSites", k]);
  for (const [plant, v] of Object.entries(cfg.lowStockTons)) for (const a of Object.keys(v)) out.push(["lowStock", `${plant}|${a}`]);
  for (const r of cfg.pour.returnReasons) out.push(["returnReasons", String(r.code)]);
  for (const k of Object.keys(cfg.ui.statusLabels)) out.push(["statusLabels", k]);
  for (const p of SINGLETON_PARTS) out.push([p, SINGLETON_KEY]);
  return out;
}

const NOISY = /(Tons|M3|TTD)$/;
/** The same value with floating-point noise on fields stored as tenths or cents, which rounds to the same row. */
function withNoise(value: unknown, noise: number): unknown {
  if (Array.isArray(value)) return value.map((v) => withNoise(v, noise));
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, typeof v === "number" && NOISY.test(k) ? v + noise : withNoise(v, noise)]),
    );
  }
  return value;
}

/** The version rule of the pipeline for one change, on a real in-memory repo: write and bump only when `changed`. */
async function commitChange(repo: MemoryConfigRepo, op: ChangeOp): Promise<void> {
  await repo.transaction(async (tx) => {
    const meta = await tx.lockMeta();
    const current = (await tx.readRows())!;
    // `applyChange` works on configs, so rebuild the config from the seeded base: the repo only ever holds `base` here.
    const result = applyChange(base, op);
    if (!result.changed) return;
    await tx.writeRows(diffRows(current, toRows(result.candidate)));
    await tx.appendAudit(result.audit.map((a) => ({
      ...a, version: meta.version + 1, actorKind: "SYSTEM" as const, actorName: "test", at: AT, action: a.action,
    })));
    await tx.setVersion(meta.version + 1);
  });
}

// **Validates: Requirements 4.8**
describe("Feature: ghostlink-admin-maps, Property 4: A no-op change writes no audit entry and does not advance the version", () => {
  it("an update equal to the stored value (after unit conversion) is a no-op", async () => {
    const all = targets(base);
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 0, max: all.length - 1 }),
        fc.constantFrom(0, 1e-12, -1e-12, 1e-13),
        async (i, noise) => {
          const [part, key] = all[i]!;
          const value = withNoise(entityValue(base, part, key), noise);
          const op = { part, action: "update", key, value } as ChangeOp;

          const result = applyChange(base, op);
          expect(result.changed).toBe(false);
          expect(result.audit).toEqual([]);
          expect(result.candidate).toBe(base);

          const repo = new MemoryConfigRepo({ now: () => AT });
          await repo.transaction(async (tx) => {
            await tx.lockMeta();
            await tx.writeRows(diffRows(undefined, toRows(base)));
            await tx.setVersion(1);
            await tx.markSeeded();
          });
          await commitChange(repo, op);
          expect((await repo.readMeta()).version).toBe(1);
          expect(await repo.readAudit()).toEqual([]);
        },
      ),
      RUNS,
    );
  });

  it("restore of an active entry and retire of a retired entry are no-ops", () => {
    const retiredFirst = applyChange(base, { part: "callSigns", action: "retire", key: "DUMP-01" });
    expect(retiredFirst.changed).toBe(true);
    const again = applyChange(retiredFirst.candidate, { part: "callSigns", action: "retire", key: "DUMP-01" });
    expect(again).toMatchObject({ changed: false, audit: [] });
    expect(again.candidate).toBe(retiredFirst.candidate);
    expect(applyChange(base, { part: "returnReasons", action: "restore", key: String(base.pour.returnReasons[0]!.code) }))
      .toMatchObject({ changed: false, audit: [] });
  });

  it("a real change is reported with one audit entry and a different candidate", () => {
    const result = applyChange(base, { part: "hydration", action: "update", key: SINGLETON_KEY,
      value: { ...base.hydration, maxConcreteAgeMin: base.hydration.maxConcreteAgeMin + 1 } });
    expect(result.changed).toBe(true);
    expect(result.audit).toHaveLength(1);
    expect(isEmptyDiff(diffRows(toRows(base), toRows(result.candidate)))).toBe(false);
    expect(base).toEqual(freshClone());
  });
});

/** Steps for one call sign through its life. */
const stepArb = fc.record({
  action: fc.constantFrom("create", "update", "retire", "restore", "delete"),
  vehicleClass: fc.constantFrom("DUMP_TRUCK", "READY_MIX"),
  tenths: fc.integer({ min: 100, max: 400 }),
  withNominal: fc.boolean(),
});

/** Applies steps in order, skipping the ones that cannot be built, and returns the audit entries and the states. */
function run(
  start: SystemConfig,
  part: ConfigPart,
  key: string,
  ops: ChangeOp[],
): { audit: ChangeAudit[]; before: unknown[]; after: unknown[]; final: SystemConfig } {
  let cfg = start;
  const audit: ChangeAudit[] = [];
  const before: unknown[] = [];
  const after: unknown[] = [];
  for (const op of ops) {
    let result;
    try {
      result = applyChange(cfg, op);
    } catch (e) {
      if (e instanceof ChangeError) continue;
      throw e;
    }
    if (!result.changed) continue;
    audit.push(...result.audit);
    before.push(entityValue(cfg, part, key));
    after.push(entityValue(result.candidate, part, key));
    cfg = result.candidate;
  }
  return { audit, before, after, final: cfg };
}

// **Validates: Requirements 11.1, 11.8**
describe("Feature: ghostlink-admin-maps, Property 13: Audit entries reconstruct prior field values", () => {
  function check(part: ConfigPart, key: string, ops: ChangeOp[]): void {
    const { audit, before, after, final } = run(base, part, key, ops);
    expect(audit.every((a) => a.part === part && a.entityKey === key)).toBe(true);
    // Each entry holds the value before and after its change.
    audit.forEach((a, i) => {
      expect(a.oldValue).toEqual(before[i]);
      expect(a.newValue).toEqual(after[i]);
    });
    if (audit.length === 0) return;
    // Replaying from the first old value reaches the final value, and each entry starts where the last one ended.
    let value = audit[0]!.oldValue;
    audit.forEach((a, i) => {
      expect(a.oldValue).toEqual(value);
      expect(a.oldValue).toEqual(before[i]);
      value = a.newValue;
    });
    expect(value).toEqual(entityValue(final, part, key));
  }

  it("holds for a call sign created, edited, retired, restored and deleted in any order", () => {
    fc.assert(
      fc.property(fc.array(stepArb, { minLength: 1, maxLength: 12 }), (steps) => {
        const ops = steps.map((s): ChangeOp => s.action === "create" || s.action === "update"
          ? { part: "callSigns", action: s.action, key: "ZZ-1", value: {
              vehicleClass: s.vehicleClass, ...(s.withNominal ? { nominalTons: s.tenths / 10 } : {}) } }
          : { part: "callSigns", action: s.action as "retire" | "restore" | "delete", key: "ZZ-1" });
        check("callSigns", "ZZ-1", ops);
      }),
      RUNS,
    );
  });

  it("holds for a return reason and for a singleton edited repeatedly", () => {
    fc.assert(
      fc.property(
        fc.array(fc.record({ action: fc.constantFrom("create", "update", "retire", "restore", "delete"), n: fc.integer({ min: 1, max: 50 }) }),
          { minLength: 1, maxLength: 10 }),
        fc.array(fc.integer({ min: 1, max: 999 }), { minLength: 1, maxLength: 8 }),
        (steps, ages) => {
          check("returnReasons", "200", steps.map((s): ChangeOp => s.action === "create" || s.action === "update"
            ? { part: "returnReasons", action: s.action, key: "200", value: { name: `R${s.n}`, label: `Reason ${s.n}` } }
            : { part: "returnReasons", action: s.action as "retire" | "restore" | "delete", key: "200" }));
          check("hydration", SINGLETON_KEY, ages.map((n): ChangeOp => ({
            part: "hydration", action: "update", key: SINGLETON_KEY, value: { ...base.hydration, maxConcreteAgeMin: n } })));
        },
      ),
      RUNS,
    );
  });

  it("reconstructs every field of an edited vehicle class", () => {
    const { audit } = run(base, "vehicleClasses", "READY_MIX", [{
      part: "vehicleClasses", action: "update", key: "READY_MIX",
      value: { ...base.vehicleClasses.READY_MIX, nominalTons: 7.5 },
    }]);
    expect(audit).toHaveLength(1);
    expect(audit[0]!.oldValue).toEqual(base.vehicleClasses.READY_MIX);
    expect(audit[0]!.newValue).toEqual({ ...base.vehicleClasses.READY_MIX, nominalTons: 7.5 });
  });
});

/** Key names the config schema treats as credentials (a copy of `CREDENTIAL_KEY`, which is not exported). */
const CREDENTIAL_KEY =
  /^(password|passwd|pwd|secret|credentials?|api_?key|access_?key|auth_?token|token|user|username|db_?user|db_?password|mysql_?\w*|pin|admin_?pin|setup_?code|salt|password_?hash|session_?token)$/i;
const CREDENTIAL_NAMES = ["password", "passwd", "secret", "token", "apiKey", "passwordHash", "password_hash", "sessionToken", "salt", "username", "mysql_host", "setupCode"];

function credentialKeysIn(value: unknown, out: string[] = []): string[] {
  if (Array.isArray(value)) value.forEach((v) => credentialKeysIn(v, out));
  else if (value !== null && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      if (CREDENTIAL_KEY.test(k) || /password/i.test(k)) out.push(k);
      credentialKeysIn(v, out);
    }
  }
  return out;
}

// **Validates: Requirements 11.4, 8.12, 25.16**
describe("Feature: ghostlink-admin-maps, Property 14: No secret appears in an audit entry", () => {
  const secretArb = fc.stringMatching(/^[a-z0-9]{12,24}$/).map((s) => `SECRET-${s}`);
  const extrasArb = fc.record({
    names: fc.uniqueArray(fc.constantFrom(...CREDENTIAL_NAMES), { minLength: 1, maxLength: 4 }),
    secrets: fc.array(secretArb, { minLength: 4, maxLength: 4 }),
    nested: fc.boolean(),
  });

  /** Changes that always alter stored data, so the audit entry exists. */
  const changeArb = fc.integer({ min: 1, max: 400 }).chain((n) =>
    fc.constantFrom<ChangeOp>(
      { part: "vehicleClasses", action: "create", key: "NEW_CLASS", value: { kind: "READY_MIX", nominalTons: n / 10 } },
      { part: "callSigns", action: "create", key: "NEW-1", value: { vehicleClass: "READY_MIX" } },
      { part: "callSigns", action: "update", key: "DUMP-01", value: { vehicleClass: "DUMP_TRUCK", nominalTons: 30 + n / 100 } },
      { part: "sites", action: "create", key: "P_NEW", value: { name: `Pour ${n}`, lat: 10.5, lon: -61.4 } },
      { part: "returnReasons", action: "create", key: "200", value: { name: "NEW", label: `Reason ${n}` } },
      { part: "hydration", action: "update", key: SINGLETON_KEY,
        value: { ...base.hydration, maxConcreteAgeMin: base.hydration.maxConcreteAgeMin + n } },
      { part: "server", action: "update", key: SINGLETON_KEY,
        value: { ...base.server, radioBufferMaxFrames: base.server.radioBufferMaxFrames + n } },
    ),
  );

  it("drops credential keys and values that ride along in a submitted value", () => {
    fc.assert(
      fc.property(changeArb, extrasArb, (op, extras) => {
        const planted: Record<string, string> = {};
        extras.names.forEach((name, i) => { planted[name] = extras.secrets[i]!; });
        const value = { ...(op.value as object), ...planted, ...(extras.nested ? { nested: { ...planted } } : {}) };
        const result = applyChange(base, { ...op, value } as ChangeOp);

        expect(result.changed).toBe(true);
        expect(result.audit).toHaveLength(1);
        const json = JSON.stringify(result.audit.map((a) => [a.oldValue, a.newValue]));
        expect(credentialKeysIn(JSON.parse(json))).toEqual([]);
        for (const secret of extras.secrets) expect(json).not.toContain(secret);
      }),
      RUNS,
    );
  });

  it("keeps the audit of the current config free of credential keys", () => {
    for (const [part, key] of targets(base)) {
      expect(credentialKeysIn(entityValue(base, part, key))).toEqual([]);
    }
  });
});

describe("config-changes", () => {
  it("refuses ops that cannot be built", () => {
    const code = (op: ChangeOp) => { try { applyChange(base, op); } catch (e) { return (e as ChangeError).code; } return "none"; };
    expect(code({ part: "callSigns", action: "create", key: "DUMP-01", value: { vehicleClass: "DUMP_TRUCK" } })).toBe("ALREADY_EXISTS");
    expect(code({ part: "callSigns", action: "update", key: "NOPE", value: {} })).toBe("NOT_FOUND");
    expect(code({ part: "sites", action: "delete", key: "TAPANA_QTZ" })).toBe("UNSUPPORTED");
    expect(code({ part: "sites", action: "update", key: "TAPANA_QTZ", value: { ...base.sites.TAPANA_QTZ, kind: "PLANT" } })).toBe("UNSUPPORTED");
    expect(code({ part: "hydration", action: "delete", key: SINGLETON_KEY })).toBe("UNSUPPORTED");
    expect(code({ part: "nope" as ConfigPart, action: "update", key: "x", value: {} })).toBe("UNKNOWN_PART");
    expect(code({ part: "vehicleClasses", action: "create", key: "X", value: "text" })).toBe("BAD_VALUE");
  });

  it("does not modify the current config and keeps retired through an update", () => {
    const frozen = structuredClone(base);
    const retired = applyChange(frozen, { part: "callSigns", action: "retire", key: "DUMP-01" });
    expect(frozen).toEqual(base);
    expect(retired.candidate.callSigns["DUMP-01"]?.retired).toBe(true);
    const edited = applyChange(retired.candidate, { part: "callSigns", action: "update", key: "DUMP-01",
      value: { vehicleClass: "DUMP_TRUCK", nominalTons: 31 } });
    expect(edited.candidate.callSigns["DUMP-01"]).toEqual({ vehicleClass: "DUMP_TRUCK", nominalTons: 31, retired: true });
  });
});
