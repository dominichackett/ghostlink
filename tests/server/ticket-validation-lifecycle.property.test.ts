import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { validateConfig, type SystemConfig } from "../../config/config-schema";
import { testConfig as systemConfig } from "../fixtures/test-config";
import type { AgentEvent } from "../../src/server/agent/crew-agent";
import type { TicketStatus } from "../../src/server/db/agent-repo";
import { InMemoryRepo } from "../../src/server/db/memory-repo";
import { decodeTicketBody, encodeTicketBody } from "../../src/protocol/ticket-body";
import { TicketService } from "../../src/server/tickets/ticket-service";
import {
  validateTicketId, validateTicketInput, type TicketField, type TicketInput,
} from "../../src/server/tickets/ticket-validation";

/**
 * Feature: radio-kiro, Property 34: Ticket validation and lifecycle
 * **Validates: Requirements 31.1, 31.2, 31.4, 31.5, 31.6, 31.7, 31.8, 31.9, 31.10, 31.11, 34.8, 34.9, 34.10**
 */
const resolved = validateConfig(structuredClone(systemConfig) as SystemConfig);
if (!resolved.valid) throw new Error("default config invalid");
const cfg = resolved.config;
const config = { get: () => cfg };
const NOW = new Date("2025-01-01T10:00:00.000Z");
const RUNS = { numRuns: 150 };

const readyMix = Object.keys(cfg.callSigns).filter((c) => cfg.vehicleClasses[cfg.callSigns[c].vehicleClass].kind === "READY_MIX");
const notReadyMix = Object.keys(cfg.callSigns).filter((c) => cfg.vehicleClasses[cfg.callSigns[c].vehicleClass].kind !== "READY_MIX");
const MAX_TENTHS = Math.round(cfg.tickets.maxVolumeM3 * 10);
const NOTES_MAX = cfg.tickets.notesMaxBytes;
const NAME_MAX = 64; // Req 31.2
const MIX_MAX = 16; // Req 31.2
const U32 = 0xffffffff;
const PLANTS = ["CONCRETE_PLANT_1", "CONCRETE_PLANT_2", "CONCRETE_PLANT_3", "CONCRETE_PLANT_4", "CONCRETE_PLANT_5"];
const bytes = (s: string) => new TextEncoder().encode(s).length;

// Characters of 1, 2, 3 and 4 UTF-8 bytes. Names never start or end with whitespace.
const CHARS = ["a", "Z", "7", "é", "ñ", "日", "€", "😀"];
/** A string of exactly `n` UTF-8 bytes built from random multibyte characters, filled with "a". */
const ofBytes = (n: number) =>
  fc.array(fc.constantFrom(...CHARS), { maxLength: 80 }).map((cs) => {
    let out = ""; let used = 0;
    for (const c of cs) { const b = bytes(c); if (used + b <= n) { out += c; used += b; } }
    return out + "a".repeat(n - used);
  });
const upTo = (min: number, max: number) => fc.integer({ min, max }).chain(ofBytes);

const asciiMix = (min: number, max: number) =>
  fc.array(fc.integer({ min: 0x20, max: 0x7e }).map((c) => String.fromCharCode(c)), { minLength: min, maxLength: max }).map((a) => a.join(""));

const iso = (sec: number, offMin: number): string => {
  if (offMin === 0) return new Date(sec * 1000).toISOString();
  const local = new Date(sec * 1000 + offMin * 60000).toISOString().slice(0, 19);
  const a = Math.abs(offMin);
  return `${local}${offMin < 0 ? "-" : "+"}${String(Math.floor(a / 60)).padStart(2, "0")}:${String(a % 60).padStart(2, "0")}`;
};
// Offsets keep the local calendar time inside four-digit years, so the shifted ISO text stays parseable.
const batchTimeArb = fc.tuple(fc.integer({ min: 0, max: U32 }), fc.constantFrom("Z", "date", "offset")).chain(([sec, kind]) => {
  if (kind === "date") return fc.constant({ sec, value: new Date(sec * 1000) as Date | string });
  if (kind === "Z") return fc.constant({ sec, value: iso(sec, 0) as Date | string });
  const s2 = Math.min(Math.max(sec, 86400), 4_000_000_000);
  return fc.integer({ min: -12 * 60, max: 14 * 60 }).map((off) => ({ sec: s2, value: iso(s2, off) as Date | string }));
});

const validArb = fc.record({
  ticketId: fc.option(fc.integer({ min: 1, max: U32 }), { nil: undefined }),
  callSign: fc.constantFrom(...readyMix),
  customer: upTo(1, NAME_MAX),
  jobSite: upTo(1, NAME_MAX),
  // A valid site lies inside the Map Bounds (Req 20.1). Bounds acceptance itself is Property 15 in map-bounds-tickets.property.test.ts.
  siteLat: fc.double({ min: cfg.map.bounds.south, max: cfg.map.bounds.north, noNaN: true }),
  siteLon: fc.double({ min: cfg.map.bounds.west, max: cfg.map.bounds.east, noNaN: true }),
  mixDesign: asciiMix(1, MIX_MAX),
  tenths: fc.integer({ min: 1, max: MAX_TENTHS }),
  bt: batchTimeArb,
  notes: upTo(0, NOTES_MAX),
  batchingPlant: fc.option(fc.constantFrom(...PLANTS), { nil: undefined }),
}).map(({ tenths, bt, ...r }) => ({ input: { ...r, volumeM3: tenths / 10, batchTime: bt.value } as TicketInput, tenths, sec: bt.sec }));

// Whitespace padding is excluded: the spec text does not say whether the byte limit applies before or after trim.
const noEdgeSpace = (s: string) => s === s.trim();
const validNoSpace = validArb.filter(({ input }) => noEdgeSpace(input.customer) && noEdgeSpace(input.jobSite));

// One violation generator per field, in form order (Req 31.2).
const violations: [TicketField, fc.Arbitrary<Partial<TicketInput>>][] = [
  ["ticketId", fc.oneof(fc.constantFrom(0, -1, U32 + 1, 1.5, Number.NaN), fc.integer({ min: U32 + 1, max: U32 * 2 })).map((ticketId) => ({ ticketId }))],
  ["callSign", fc.oneof(fc.constantFrom(...notReadyMix), fc.constant("NOT-PROVISIONED"), fc.constant("")).map((callSign) => ({ callSign }))],
  ["customer", fc.oneof(fc.constantFrom("", "   "), ofBytes(NAME_MAX + 1)).map((customer) => ({ customer }))],
  ["jobSite", fc.oneof(fc.constantFrom("", "\t "), ofBytes(NAME_MAX + 1)).map((jobSite) => ({ jobSite }))],
  ["siteLat", fc.oneof(fc.constantFrom(Number.NaN, Infinity, -Infinity, 90.000001, -90.000001), fc.double({ min: 90.001, max: 1e6 })).map((siteLat) => ({ siteLat }))],
  ["siteLon", fc.oneof(fc.constantFrom(Number.NaN, Infinity, 180.000001, -180.000001), fc.double({ min: 180.001, max: 1e6 })).map((siteLon) => ({ siteLon }))],
  ["mixDesign", fc.oneof(
    fc.constant(""), asciiMix(MIX_MAX + 1, MIX_MAX + 5),
    fc.tuple(asciiMix(0, 5), fc.constantFrom("é", "日", "\x1f", "\x7f", "\n", "😀"), asciiMix(0, 5)).map((p) => p.join("")),
  ).map((mixDesign) => ({ mixDesign }))],
  ["volumeM3", fc.oneof(
    fc.constantFrom(0, -0.1, -5, Number.NaN, Infinity, (MAX_TENTHS + 1) / 10),
    fc.integer({ min: MAX_TENTHS + 1, max: MAX_TENTHS * 50 }).map((t) => t / 10),
    fc.integer({ min: 0, max: MAX_TENTHS - 1 }).map((t) => (t + 0.5) / 10),
  ).map((volumeM3) => ({ volumeM3 }))],
  ["batchTime", fc.oneof(
    fc.constantFrom<Date | string>("", "not a time", "2025-01-01T08:30:00", "2025-01-01", new Date(Number.NaN), new Date(-1000), new Date((U32 + 1) * 1000)),
    fc.integer({ min: U32 + 1, max: U32 + 1e6 }).map((s) => new Date(s * 1000)),
  ).map((batchTime) => ({ batchTime }))],
  ["notes", ofBytes(NOTES_MAX + 1).map((notes) => ({ notes }))],
  ["batchingPlant", fc.oneof(
    fc.constantFrom("CONCRETE_PLANT_0", "CONCRETE_PLANT_6", "concrete_plant_1", "BLOCK_PLANT", "", " "),
    fc.string().filter((s) => !PLANTS.includes(s)),
  ).map((batchingPlant) => ({ batchingPlant }))],
];
const ORDER = violations.map(([f]) => f);

describe("Property 34: Ticket validation and lifecycle", () => {
  it("accepts every valid input, stores it, and the stored fields round-trip through the Ticket Body", async () => {
    await fc.assert(fc.asyncProperty(validNoSpace, async ({ input, tenths, sec }) => {
      expect(validateTicketInput(input, cfg).ok).toBe(true);
      const repo = new InMemoryRepo();
      const svc = new TicketService({ repo, config, now: () => NOW });
      const r = await svc.create(input);
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      const row = r.value;
      expect(row).toMatchObject({ revision: 1, ticketStatus: "CREATED", deliveryState: "PENDING", callSign: input.callSign });
      if (input.ticketId != null) expect(row.ticketId).toBe(input.ticketId);
      expect(row.batchingPlant ?? undefined).toBe(input.batchingPlant);
      expect(row.volumeTenths).toBe(tenths);
      expect(Math.floor(row.batchTime.getTime() / 1000)).toBe(sec);
      const back = decodeTicketBody(encodeTicketBody({
        action: 0, batchTime: Math.floor(row.batchTime.getTime() / 1000), siteLat: row.siteLat, siteLon: row.siteLon,
        volumeTenths: row.volumeTenths, mixDesign: row.mixDesign, customer: row.customer, jobSite: row.jobSite, notes: row.notes ?? "",
      }));
      expect(back).toEqual({
        action: 0, batchTime: sec, siteLat: Math.fround(input.siteLat), siteLon: Math.fround(input.siteLon), volumeTenths: tenths,
        mixDesign: input.mixDesign, customer: input.customer, jobSite: input.jobSite, notes: input.notes ?? "",
      });
    }), RUNS);
  });

  it("accepts the boundary values and rejects one step beyond, naming the field", () => {
    const base = (fc.sample(validNoSpace, 1)[0]).input;
    const f = (o: Partial<TicketInput>) => { const r = validateTicketInput({ ...base, ...o }, cfg); return r.ok ? "ok" : r.field; };
    fc.assert(fc.property(ofBytes(NAME_MAX), ofBytes(NAME_MAX + 1), ofBytes(NOTES_MAX), ofBytes(NOTES_MAX + 1), (n64, n65, notesMax, notesOver) => {
      expect(f({ customer: n64 })).toBe("ok");
      expect(f({ jobSite: n64 })).toBe("ok");
      expect(f({ customer: n65 })).toBe("customer");
      expect(f({ jobSite: n65 })).toBe("jobSite");
      expect(f({ notes: notesMax })).toBe("ok");
      expect(f({ notes: notesOver })).toBe("notes");
      expect(f({ volumeM3: MAX_TENTHS / 10 })).toBe("ok");
      expect(f({ volumeM3: (MAX_TENTHS + 1) / 10 })).toBe("volumeM3");
      expect(f({ volumeM3: 0.1 })).toBe("ok");
      expect(f({ volumeM3: 0 })).toBe("volumeM3");
      expect(f({ mixDesign: "x".repeat(MIX_MAX) })).toBe("ok");
      expect(f({ mixDesign: "x".repeat(MIX_MAX + 1) })).toBe("mixDesign");
      expect(f({ batchTime: new Date(0) })).toBe("ok");
      expect(f({ batchTime: new Date(U32 * 1000) })).toBe("ok");
      expect(f({ batchTime: new Date(-1000) })).toBe("batchTime");
      expect(f({ batchTime: new Date((U32 + 1) * 1000) })).toBe("batchTime");
      // The range limits themselves lie outside the default Map Bounds, so they are tested with world-wide bounds (Req 20.6).
      const world = { ...cfg, map: { bounds: { west: -180, south: -90, east: 180, north: 90 } } };
      expect(validateTicketInput({ ...base, siteLat: 90, siteLon: 180 }, world).ok).toBe(true);
      expect(validateTicketInput({ ...base, siteLat: -90, siteLon: -180 }, world).ok).toBe(true);
    }), RUNS);
    expect(validateTicketId(1)).toBeUndefined();
    expect(validateTicketId(U32)).toBeUndefined();
    expect(validateTicketId(0)?.field).toBe("ticketId");
    expect(validateTicketId(U32 + 1)?.field).toBe("ticketId");
  });

  it("rejects an input with a violation in any field with 400 naming that field, and stores nothing", async () => {
    await fc.assert(fc.asyncProperty(
      validNoSpace, fc.integer({ min: 0, max: violations.length - 1 }).chain((i) => violations[i][1].map((v) => [violations[i][0], v] as const)),
      async ({ input }, [field, patch]) => {
        const bad = { ...input, ...patch } as TicketInput;
        const v = validateTicketInput(bad, cfg);
        expect(v.ok).toBe(false);
        if (v.ok) return;
        expect(v).toMatchObject({ status: 400, field });
        const repo = new InMemoryRepo(); const events: AgentEvent[] = [];
        const svc = new TicketService({ repo, config, publish: (e) => void events.push(...e), now: () => NOW });
        const r = await svc.create(bad);
        expect(r).toMatchObject({ ok: false, status: 400, field });
        expect(await repo.listTicketsLatest()).toEqual([]);
        expect(events).toEqual([]);
      }), RUNS);
  });

  it("reports the first failing field in form order when several fields are invalid", () => {
    fc.assert(fc.property(
      validNoSpace, fc.uniqueArray(fc.integer({ min: 0, max: violations.length - 1 }), { minLength: 2, maxLength: 4 }),
      ({ input }, idx) => {
        let bad = { ...input } as TicketInput;
        for (const i of idx) bad = { ...bad, ...fc.sample(violations[i][1], 1)[0] } as TicketInput;
        const v = validateTicketInput(bad, cfg);
        expect(v.ok).toBe(false);
        if (!v.ok) expect(v.field).toBe(ORDER[Math.min(...idx)]);
      }), RUNS);
  });

  // ---- Lifecycle ----
  const STATUSES: TicketStatus[] = ["CREATED", "SENT", "ACKNOWLEDGED", "ARRIVED_POURING", "COMPLETED", "CANCELLED"];
  // Independent model of the design.md "Ticket state rules" table.
  const MODEL = {
    update: { from: ["CREATED", "SENT", "ACKNOWLEDGED"], to: "CREATED", revision: true },
    cancel: { from: ["CREATED", "SENT", "ACKNOWLEDGED", "ARRIVED_POURING"], to: "CANCELLED", revision: true },
    arrived: { from: ["SENT", "ACKNOWLEDGED"], to: "ARRIVED_POURING", revision: false },
    complete: { from: ["SENT", "ACKNOWLEDGED", "ARRIVED_POURING"], to: "COMPLETED", revision: false },
  } as const;
  type Step =
    | { kind: "update"; input: TicketInput }
    | { kind: "cancel" | "arrived" | "complete" }
    | { kind: "force"; status: TicketStatus };
  const stepArb: fc.Arbitrary<Step> = fc.oneof(
    { weight: 3, arbitrary: validNoSpace.map(({ input }) => ({ kind: "update", input: { ...input, ticketId: null } }) as Step) },
    { weight: 2, arbitrary: fc.constant<Step>({ kind: "cancel" }) },
    { weight: 3, arbitrary: fc.constant<Step>({ kind: "arrived" }) },
    { weight: 3, arbitrary: fc.constant<Step>({ kind: "complete" }) },
    { weight: 4, arbitrary: fc.constantFrom(...STATUSES).map((status) => ({ kind: "force", status }) as Step) },
  );

  it("follows the lifecycle table exactly over random action sequences", async () => {
    await fc.assert(fc.asyncProperty(
      validNoSpace, fc.constantFrom(1, 2, 253, 254, 255), fc.array(stepArb, { minLength: 1, maxLength: 25 }),
      async ({ input }, startRev, steps) => {
        const repo = new InMemoryRepo(); const events: AgentEvent[] = []; const stored: number[] = [];
        const svc = new TicketService({ repo, config, publish: (e) => void events.push(...e), now: () => NOW });
        svc.onRevisionStored = (t) => void stored.push(t.revision);
        const created = await svc.create({ ...input, ticketId: 7 });
        if (!created.ok) throw new Error("create failed");
        if (startRev > 1) await repo.insertTicket({ ...created.value, revision: startRev });
        let m: { status: TicketStatus; revision: number } = { status: "CREATED", revision: startRev };
        const id = 7;
        const latest = async () => (await repo.getTicketLatest(id))!;
        const sizeNow = async () => (await repo.listTicketRevisions(id)).length;

        for (const s of steps) {
          const before = await repo.listTicketRevisions(id);
          const evBefore = events.length; const stBefore = stored.length;
          if (s.kind === "force") {
            await repo.updateTicket(id, m.revision, { ticketStatus: s.status });
            m = { ...m, status: s.status };
            continue;
          }
          const r = s.kind === "update" ? await svc.update(id, s.input)
            : s.kind === "cancel" ? await svc.cancel(id)
            : s.kind === "arrived" ? await svc.markArrived(id) : await svc.markCompleted(id);
          const rule = MODEL[s.kind];
          const noop = s.kind === "complete" && m.status === "COMPLETED";
          const legal = noop || ((rule.from as readonly string[]).includes(m.status) && m.revision < 255);
          expect(r.ok, `${s.kind} from ${m.status} rev ${m.revision}`).toBe(legal);
          const after = await repo.listTicketRevisions(id);
          if (!legal) {
            expect(r).toMatchObject({ ok: false, status: 409 });
            expect(after).toEqual(before);
            expect(events.length).toBe(evBefore);
            expect(stored.length).toBe(stBefore);
          } else if (noop) {
            expect(after).toEqual(before);
            expect(events.length).toBe(evBefore);
            expect(stored.length).toBe(stBefore);
          } else if (rule.revision) {
            m = { status: rule.to, revision: m.revision + 1 };
            expect(after.length).toBe(before.length + 1);
            expect(events.length).toBe(evBefore + 1);
            expect(stored.length).toBe(stBefore + 1);
            expect(stored[stored.length - 1]).toBe(m.revision);
            const row = await latest();
            expect(row).toMatchObject({ revision: m.revision, ticketStatus: rule.to, deliveryState: "PENDING", action: s.kind === "cancel" ? "CANCEL" : "ISSUE" });
            if (s.kind === "update") expect(row.customer).toBe((s as { input: TicketInput }).input.customer);
          } else {
            m = { ...m, status: rule.to };
            expect(after.length).toBe(before.length);
            expect(events.length).toBe(evBefore + 1);
            expect(stored.length).toBe(stBefore);
          }
          const row = await latest();
          expect(row.ticketStatus).toBe(m.status);
          expect(row.revision).toBe(m.revision);
          expect(await sizeNow()).toBe(after.length);
        }
      }), RUNS);
  });

  it("rejects an invalid update with 400 and leaves the ticket unchanged", async () => {
    await fc.assert(fc.asyncProperty(
      validNoSpace, validNoSpace, fc.integer({ min: 0, max: violations.length - 1 }).chain((i) => violations[i][1].map((v) => [violations[i][0], v] as const)),
      async ({ input }, { input: next }, [field, patch]) => {
        const repo = new InMemoryRepo(); const events: AgentEvent[] = [];
        const svc = new TicketService({ repo, config, publish: (e) => void events.push(...e), now: () => NOW });
        await svc.create({ ...input, ticketId: 3 });
        const before = await repo.listTicketRevisions(3); const ev = events.length;
        const r = await svc.update(3, { ...next, ...patch, ticketId: undefined } as TicketInput);
        // A ticketId violation is ignored by update (the ID is the path argument), so only other fields apply.
        if (field === "ticketId") { expect(r.ok).toBe(true); return; }
        expect(r).toMatchObject({ ok: false, status: 400, field });
        expect(await repo.listTicketRevisions(3)).toEqual(before);
        expect(events.length).toBe(ev);
      }), RUNS);
  });
});
