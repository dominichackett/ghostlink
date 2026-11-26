import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { SITE_CODES, validateConfig, type SystemConfig } from "../../config/config-schema";
import { systemConfig } from "../../config/system-config";
import { applyDiff, diffRows } from "../../src/server/config/config-repo";
import { fromRows, toRows } from "../../src/server/config/config-rows";
import {
  checkReferences,
  checkSavedSiteUnique,
  referenceKindFor,
  type ReferenceOp,
} from "../../src/server/config/reference-rules";

const base = systemConfig as SystemConfig;
const RUNS = { numRuns: 200 };
const clone = <T>(v: T): T => structuredClone(v);

/** Counts for every key of every kind, so any operation is tested against any numbers. */
const KEYS = [
  "frames", "trucks", "positions", "tonnage_log", "tickets", "pour_records", "hydration_timers", "alerts",
  "returned_concrete", "volume_audit", "cfg_call_signs", "open_tickets", "active_hydration_timers", "open_loads",
];
const countsArb = fc.dictionary(fc.constantFrom(...KEYS), fc.integer({ min: 0, max: 50 }));

describe("reference-rules: call signs (Req 5.10-5.13)", () => {
  it("blocks delete of a referenced call sign with per-table counts and names Retire", () => {
    const v = checkReferences({ part: "callSigns", action: "delete", key: "DT01" }, { frames: 12, tickets: 2, alerts: 0 });
    expect(v.ok).toBe(false);
    if (v.ok) return;
    expect(v.status).toBe(409);
    expect(v.message).toBe("Call sign DT01 is referenced by frames (12), tickets (2). Retire the call sign instead of deleting it.");
  });

  it("allows delete when every count is zero", () => {
    expect(checkReferences({ part: "callSigns", action: "delete", key: "DT01" }, { frames: 0, trucks: 0 })).toEqual({ ok: true });
  });

  it("asks for confirmation when retiring a call sign with open tickets or active timers, not otherwise", () => {
    const op: ReferenceOp = { part: "callSigns", action: "retire", key: "DT01" };
    const v = checkReferences(op, { open_tickets: 1, active_hydration_timers: 2, open_loads: 0 });
    expect(v).toEqual({
      ok: true,
      confirm: "Call sign DT01 has 1 open ticket and 2 active hydration timers. Confirm to retire the call sign anyway.",
    });
    expect(checkReferences(op, { open_tickets: 0, active_hydration_timers: 0, open_loads: 3 })).toEqual({ ok: true });
  });

  it("blocks a vehicle class change while a ticket or load is open, but not for a timer alone", () => {
    const op: ReferenceOp = { part: "callSigns", action: "update", key: "DT01", changed: ["vehicleClass"] };
    const v = checkReferences(op, { open_tickets: 1, open_loads: 2 });
    expect(v.ok).toBe(false);
    if (!v.ok) {
      expect(v.status).toBe(409);
      expect(v.message).toContain("1 open ticket and 2 open loads");
    }
    expect(checkReferences(op, { active_hydration_timers: 4 })).toEqual({ ok: true });
  });

  it("needs counts only for the operations that read them", () => {
    expect(referenceKindFor({ part: "callSigns", action: "delete", key: "A" })).toBe("CALL_SIGN");
    expect(referenceKindFor({ part: "callSigns", action: "retire", key: "A" })).toBe("CALL_SIGN_OPEN");
    expect(referenceKindFor({ part: "callSigns", action: "update", key: "A", changed: ["vehicleClass"] })).toBe("CALL_SIGN_OPEN");
    expect(referenceKindFor({ part: "callSigns", action: "update", key: "A", changed: [] })).toBeUndefined();
    expect(referenceKindFor({ part: "vehicleClasses", action: "delete", key: "X" })).toBe("VEHICLE_CLASS");
    expect(referenceKindFor({ part: "returnReasons", action: "delete", key: "3" })).toBe("RETURN_REASON");
    expect(referenceKindFor({ part: "savedSites", action: "delete", key: "P" })).toBeUndefined();
  });
});

describe("reference-rules: vehicle classes and return reasons (Req 7.2, 7.5)", () => {
  it("blocks removal and a kind change of a class used by call signs, naming them", () => {
    const rm = checkReferences({ part: "vehicleClasses", action: "delete", key: "TIPPER" }, { cfg_call_signs: 2, trucks: 5 }, ["DT01", "DT02"]);
    expect(rm.ok).toBe(false);
    if (!rm.ok) expect(rm.message).toContain("used by 2 call signs (DT01, DT02)");
    const kind = checkReferences({ part: "vehicleClasses", action: "update", key: "TIPPER", changed: ["kind"] }, { cfg_call_signs: 1 }, ["DT01"]);
    expect(kind.ok).toBe(false);
    if (!kind.ok) expect(kind.status).toBe(409);
  });

  it("allows an unused class to be removed and a used class to change its tonnage", () => {
    expect(checkReferences({ part: "vehicleClasses", action: "delete", key: "T" }, { cfg_call_signs: 0 })).toEqual({ ok: true });
    expect(checkReferences({ part: "vehicleClasses", action: "update", key: "T", changed: [] }, { cfg_call_signs: 9 })).toEqual({ ok: true });
  });

  it("blocks delete of a referenced return reason and names Retire; allows an unreferenced one", () => {
    const v = checkReferences({ part: "returnReasons", action: "delete", key: "3" }, { pour_records: 4, returned_concrete: 0, volume_audit: 1 });
    expect(v.ok).toBe(false);
    if (!v.ok) {
      expect(v.status).toBe(409);
      expect(v.message).toBe("Return reason 3 is referenced by pour_records (4), volume_audit (1). Retire the reason instead of deleting it.");
    }
    expect(checkReferences({ part: "returnReasons", action: "delete", key: "3" }, {})).toEqual({ ok: true });
  });
});

describe("reference-rules: sites (Req 6.2-6.5)", () => {
  it("refuses to add a Protocol Site and to remove one", () => {
    const add = checkReferences({ part: "sites", action: "create", key: "NEW_PLANT" });
    const rm = checkReferences({ part: "sites", action: "delete", key: "TAPANA_QTZ" });
    expect(add.ok).toBe(false);
    expect(rm.ok).toBe(false);
    if (!rm.ok) expect(rm.message).toContain("Frame Protocol v0x02");
  });

  it("the shipped Seed File is a valid starting point for the properties", () => {
    expect(validateConfig(base).valid).toBe(true);
    expect(Object.keys(base.sites).sort()).toEqual([...SITE_CODES].sort());
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// Property tests. `ChangeOp` and `applyChange` (task 5.1, config-changes.ts) were not available, so the operation shape
// is `ReferenceOp` and the candidate is built by the small helpers below. When 5.1 lands, see the report: replace
// `setRetired` and `addSavedSite` with `applyChange` and keep the assertions.
// ---------------------------------------------------------------------------------------------------------------------

type Entry = "callSign" | "returnReason";
/** Stand-in for applyChange retire/restore: sets or clears the Retired flag of one entry. */
function setRetired(cfg: SystemConfig, kind: Entry, key: string, retired: boolean): SystemConfig {
  const next = clone(cfg);
  const entry = kind === "callSign" ? next.callSigns[key] : next.pour.returnReasons.find((r) => String(r.code) === key);
  if (!entry) throw new Error(`No ${kind} ${key}`);
  if (retired) entry.retired = true;
  else delete entry.retired;
  return next;
}

/** Stand-in for applyChange create on `savedSites`: the candidate that validateConfig sees. */
function addSavedSite(cfg: SystemConfig, code: string, name: string): SystemConfig {
  const next = clone(cfg);
  next.savedSites[code] = { name, lat: cfg.map.bounds.south + 0.01, lon: cfg.map.bounds.west + 0.01 };
  return next;
}

describe("Property 6: retiring then restoring a call sign or return reason is a round trip", () => {
  // Feature: ghostlink-admin-maps, Property 6: Retiring then restoring a call sign or return reason is a round trip
  // **Validates: Requirements 5.7, 5.9, 7.3**
  const openCallSigns = Object.keys(base.callSigns).filter((k) => base.callSigns[k].retired !== true);
  const openReasons = base.pour.returnReasons.filter((r) => r.retired !== true).map((r) => String(r.code));
  const label = fc.stringMatching(/^[A-Za-z0-9 ]{1,20}$/).filter((s) => s.trim().length > 0);

  it("has entries to test", () => {
    expect(openCallSigns.length).toBeGreaterThan(0);
    expect(openReasons.length).toBeGreaterThan(0);
  });

  it("holds for every call sign and return reason, through the real row diff and retiredAt stamping", () => {
    fc.assert(
      fc.property(
        fc.constantFrom<Entry>("callSign", "returnReason"),
        fc.nat(),
        label,
        countsArb,
        (kind, pick, newLabel, counts) => {
          const keys = kind === "callSign" ? openCallSigns : openReasons;
          const key = keys[pick % keys.length];
          // Start from the seed with a generated label, so the entry differs between runs.
          let original = clone(base);
          if (kind === "returnReason") original.pour.returnReasons.find((r) => String(r.code) === key)!.label = newLabel;
          expect(validateConfig(original).valid).toBe(true);

          const part = kind === "callSign" ? "callSigns" : "returnReasons";
          const retireVerdict = checkReferences({ part, action: "retire", key }, counts);
          const restoreVerdict = checkReferences({ part, action: "restore", key }, counts);
          expect(retireVerdict.ok).toBe(true);
          expect(restoreVerdict).toEqual({ ok: true });

          const t1 = new Date("2026-03-01T10:00:00Z");
          const t2 = new Date("2026-03-02T10:00:00Z");
          const rows0 = toRows(original);
          const retiredCfg = setRetired(original, kind, key, true);
          expect(validateConfig(retiredCfg).valid).toBe(true);
          const rows1 = applyDiff(rows0, diffRows(rows0, toRows(retiredCfg)), t1);

          const pick0 = (r: typeof rows0) => (kind === "callSign" ? r.callSigns.find((x) => x.callSign === key)! : r.returnReasons.find((x) => String(x.code) === key)!);
          const strip = (row: object) => {
            const { retired: _r, retiredAt: _t, ...rest } = row as Record<string, unknown>;
            return rest;
          };
          // In between: retired flag and time are set and every other field is unchanged.
          expect(pick0(rows1).retired).toBe(true);
          expect(pick0(rows1).retiredAt).toEqual(t1);
          expect(strip(pick0(rows1))).toEqual(strip(pick0(rows0)));
          // The retired entry stays in the config the API returns, with the flag set (Req 5.7).
          const served = fromRows(rows1, base.db);
          const servedEntry = kind === "callSign" ? served.callSigns[key] : served.pour.returnReasons.find((r) => String(r.code) === key)!;
          expect(servedEntry.retired).toBe(true);

          const restoredCfg = setRetired(fromRows(rows1, base.db), kind, key, false);
          const rows2 = applyDiff(rows1, diffRows(rows1, toRows(restoredCfg)), t2);
          expect(pick0(rows2)).toEqual(pick0(rows0));
          expect(fromRows(rows2, base.db)).toEqual(fromRows(rows0, base.db));
        },
      ),
      RUNS,
    );
  });
});

describe("Property 7: Protocol Site identity is immutable", () => {
  // Feature: ghostlink-admin-maps, Property 7: Protocol Site identity is immutable
  // **Validates: Requirements 6.2, 6.3**
  const changedArb = fc
    .subarray(["code", "kind"] as const, { minLength: 1 })
    .chain((identity) => fc.subarray(["vehicleClass"] as const).map((extra) => [...identity, ...extra]));

  it("rejects any change of code or kind, and any removal, and leaves the stored site unchanged", () => {
    fc.assert(
      fc.property(fc.constantFrom(...SITE_CODES), changedArb, fc.boolean(), countsArb, (code, changed, remove, counts) => {
        const before = clone(base);
        const op: ReferenceOp = remove
          ? { part: "sites", action: "delete", key: code }
          : { part: "sites", action: "update", key: code, changed };
        const v = checkReferences(op, counts);
        expect(v.ok).toBe(false);
        if (!v.ok) {
          expect(v.status).toBe(remove ? 409 : 422);
          expect(v.code).toBe("PROTOCOL_SITE_FIXED");
          expect(v.message).toContain(code);
          expect(v.message).toContain("Frame Protocol v0x02");
        }
        expect(base).toEqual(before);
        expect(base.sites[code]).toEqual(before.sites[code]);
      }),
      RUNS,
    );
  });

  it("allows an edit that changes only name or coordinates", () => {
    fc.assert(
      fc.property(fc.constantFrom(...SITE_CODES), countsArb, (code, counts) => {
        expect(checkReferences({ part: "sites", action: "update", key: code, changed: [] }, counts)).toEqual({ ok: true });
      }),
      RUNS,
    );
  });
});

describe("Property 8: Saved Pour Site codes and names are unique", () => {
  // Feature: ghostlink-admin-maps, Property 8: Saved Pour Site codes and names are unique
  // **Validates: Requirements 6.4, 6.5**
  const savedCode = fc.stringMatching(/^[A-Z0-9_]{1,12}$/).map((c) => `P_${c}`);
  /** A valid Sites Config Table state: the seed Protocol Sites plus generated Saved Pour Sites. */
  const stateArb = fc.uniqueArray(savedCode, { maxLength: 5 }).map((codes) => {
    const cfg = clone(base);
    codes.forEach((c, i) => {
      cfg.savedSites[c] = { name: `Saved pour ${i}`, lat: cfg.map.bounds.south + 0.01 * (i + 1), lon: cfg.map.bounds.west + 0.01 };
    });
    return cfg;
  });
  const caseMask = fc.array(fc.boolean(), { minLength: 80, maxLength: 80 });
  const recase = (s: string, mask: boolean[]) => [...s].map((ch, i) => (mask[i % mask.length] ? ch.toUpperCase() : ch.toLowerCase())).join("");
  const anyName = fc.stringMatching(/^[A-Za-z0-9 ]{1,20}$/).filter((s) => s.trim().length > 0);

  it("rejects a code that already exists and leaves the table unchanged", () => {
    fc.assert(
      fc.property(stateArb, fc.nat(), anyName, (cfg, pick, name) => {
        const existing = [...Object.keys(cfg.sites), ...Object.keys(cfg.savedSites)];
        const code = existing[pick % existing.length];
        const before = clone(cfg);
        const v = checkSavedSiteUnique(cfg, code, { name: `${name} unique-zz` });
        expect(v.ok).toBe(false);
        if (!v.ok) {
          expect(v.status).toBe(409);
          expect(v.code).toBe("SITE_CODE_TAKEN");
        }
        expect(cfg).toEqual(before);
      }),
      RUNS,
    );
  });

  it("rejects a name equal to another site's name ignoring case, and validateConfig rejects the same candidate", () => {
    fc.assert(
      fc.property(stateArb, fc.nat(), caseMask, savedCode, (cfg, pick, mask, code) => {
        fc.pre(!(code in cfg.sites) && !(code in cfg.savedSites));
        const names = [...Object.values(cfg.sites), ...Object.values(cfg.savedSites)].map((s) => s.name);
        const name = recase(names[pick % names.length], mask);
        const before = clone(cfg);
        const v = checkSavedSiteUnique(cfg, code, { name });
        expect(v.ok).toBe(false);
        if (!v.ok) {
          expect(v.status).toBe(409);
          expect(v.code).toBe("SITE_NAME_TAKEN");
        }
        expect(cfg).toEqual(before);
        // The backstop: a candidate with the duplicate would fail validateConfig as well.
        expect(validateConfig(addSavedSite(cfg, code, name)).valid).toBe(false);
      }),
      RUNS,
    );
  });

  it("accepts a new code with a new name, and the candidate validates", () => {
    fc.assert(
      fc.property(stateArb, savedCode, fc.nat({ max: 9999 }), (cfg, code, n) => {
        fc.pre(!(code in cfg.sites) && !(code in cfg.savedSites));
        const name = `Fresh customer ${n}`;
        expect(checkSavedSiteUnique(cfg, code, { name })).toEqual({ ok: true });
        expect(validateConfig(addSavedSite(cfg, code, name)).valid).toBe(true);
      }),
      RUNS,
    );
  });

  it("lets an edit keep the site's own name", () => {
    const cfg = addSavedSite(base, "P_KEEP", "Keep Me");
    expect(checkSavedSiteUnique(cfg, "P_KEEP", { name: "KEEP ME" }, "update")).toEqual({ ok: true });
    expect(checkSavedSiteUnique(cfg, "P_KEEP", { name: Object.values(base.sites)[0].name }, "update").ok).toBe(false);
  });
});
