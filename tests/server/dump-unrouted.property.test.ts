import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { DestinationCode, SourceCode, StatusCode } from "../../src/protocol/types";
import { raiseDumpUnrouted } from "../../src/server/agent/alerts";
import type { AgentEvent } from "../../src/server/agent/crew-agent";
import { aggregateForSource, plantForDestination } from "../../src/server/agent/inventory";
import {
  allLog, frameIdOf, haulFrame, harness, receivedAfter, stockpiles, T0,
} from "./haul-ingest-helpers";

const QUARRIES = [SourceCode.TAPANA_QTZ, SourceCode.MARACAS_LMS] as const;
const PLANTS = [
  DestinationCode.BLOCK_PLANT, DestinationCode.CONCRETE_PLANT_1, DestinationCode.CONCRETE_PLANT_2,
  DestinationCode.CONCRETE_PLANT_3, DestinationCode.CONCRETE_PLANT_4, DestinationCode.CONCRETE_PLANT_5,
];

/** A code that is not a quarry source: the downlink code, or any other 16-bit value. */
const nonQuarry = fc.oneof(fc.constant<number>(SourceCode.DOWNLINK), fc.integer({ min: 3, max: 0xffff }));
/** A code that is not a Destination Plant: 0 (no destination, the user's case) or any other unused value. */
const nonPlant = fc.oneof(
  fc.constant<number>(DestinationCode.DOWNLINK),
  fc.integer({ min: 1, max: 0xf }),
  fc.integer({ min: 0x25, max: 0xffff }),
);
const anyQuarry = fc.constantFrom<number>(...QUARRIES);
const anyPlant = fc.constantFrom<number>(...PLANTS);
const callSign = fc.constantFrom("TD-01", "TD-02", "TD-03");
const volume = fc.option(fc.integer({ min: 0, max: 0xffff }), { nil: undefined });

/**
 * An unrouted dump: the destination is not a plant, or neither the dump frame nor the linked LOADED frame names a
 * quarry (Req 12.1). `loaded` is the optional linked frame.
 */
const unrouted = fc.oneof(
  // no plant, any source, with or without a linked LOADED frame
  fc.record({
    callSign, dest: nonPlant, source: fc.oneof(anyQuarry, nonQuarry),
    loaded: fc.option(fc.record({ source: fc.oneof(anyQuarry, nonQuarry), volume }), { nil: undefined }),
  }),
  // a plant, but no quarry on either frame
  fc.record({
    callSign, dest: anyPlant, source: nonQuarry,
    loaded: fc.option(fc.record({ source: nonQuarry, volume }), { nil: undefined }),
  }),
);

type Unrouted = typeof unrouted extends fc.Arbitrary<infer T> ? T : never;

function frames(s: Unrouted) {
  const loadedTs = T0;
  const dumpTs = T0 + 60;
  const loaded = s.loaded
    ? haulFrame({
      callSign: s.callSign, status: StatusCode.LOADED, ts: loadedTs, seq: 1, source: s.loaded.source,
      dest: s.dest, volumeTenths: s.loaded.volume,
    })
    : undefined;
  const dump = haulFrame({
    callSign: s.callSign, status: StatusCode.DUMPED_AT_HOPPER, ts: dumpTs, seq: 2, source: s.source, dest: s.dest,
  });
  return { loaded, dump, dumpTs, dumpId: frameIdOf(s.callSign, 2, dumpTs) };
}

/** The source a human reads off the dump: the linked LOADED frame's, else the dump frame's (design, Unrouted dump handling). */
const resolvedSource = (s: Unrouted): number => (s.loaded ? s.loaded.source : s.source);

/** The scenarios of `unrouted` that the generator can make routed through the dump frame's own source. */
const isRouted = (s: Unrouted): boolean =>
  plantForDestination(s.dest) !== undefined &&
  (aggregateForSource(resolvedSource(s)) ?? aggregateForSource(s.source)) !== undefined;

describe("Property 14: Unrouted DUMPED_AT_HOPPER writes no Haul Log entry or Stockpile change", () => {
  it("Feature: haul-cubic-yards, Property 14: Unrouted DUMPED_AT_HOPPER writes no Haul Log entry or Stockpile change", async () => {
    // **Validates: Requirements 12.1, 12.2**
    await fc.assert(
      fc.asyncProperty(unrouted.filter((s) => !isRouted(s)), async (s) => {
        const h = harness();
        const f = frames(s);
        if (f.loaded) await h.svc.ingest(f.loaded, "RADIO", receivedAfter(T0));
        const before = await stockpiles(h.repo);
        const r = await h.svc.ingest(f.dump, "RADIO", receivedAfter(f.dumpTs));

        // The frame is accepted, stored, recorded as the status and consumes the open LOADED frame (Req 12.8).
        expect(r).toMatchObject({ ok: true, status: 200, outcome: "accepted" });
        expect(await h.repo.getFrameByFrameId(f.dumpId)).toMatchObject({ callSign: s.callSign, destCode: s.dest });
        expect(await h.repo.getTruck(s.callSign)).toMatchObject({
          lastStatus: StatusCode.DUMPED_AT_HOPPER, openLoadedFrameId: null,
        });

        // No Haul Log entry and no stockpile change (Req 12.1).
        expect(await allLog(h.repo)).toEqual([]);
        expect(await stockpiles(h.repo)).toEqual(before);

        // Exactly one alert with the call sign, Frame ID, codes and frame timestamp (Req 12.2).
        const alerts = await h.repo.findAlerts({ type: "DUMP_UNROUTED" });
        expect(alerts).toHaveLength(1);
        expect(alerts[0]).toMatchObject({
          callSign: s.callSign, frameId: f.dumpId, status: "ACTIVE", createdAt: new Date(f.dumpTs * 1000),
          detail: { sourceCode: resolvedSource(s), destCode: s.dest },
        });
      }),
      { numRuns: 200 },
    );
  }, 30_000); // property run; parallel load can exceed the 5 s default
});

describe("Property 15: At most one Unrouted Dump Alert per Frame ID", () => {
  it("Feature: haul-cubic-yards, Property 15: At most one Unrouted Dump Alert per Frame ID", async () => {
    // **Validates: Requirements 12.3**
    await fc.assert(
      fc.asyncProperty(
        unrouted.filter((s) => !isRouted(s)),
        fc.array(fc.constantFrom<"RADIO" | "INTERNET">("RADIO", "INTERNET"), { minLength: 1, maxLength: 6 }),
        async (s, channels) => {
          const h = harness();
          const f = frames(s);
          if (f.loaded) await h.svc.ingest(f.loaded, "RADIO", receivedAfter(T0));
          for (const ch of channels) await h.svc.ingest(f.dump, ch, receivedAfter(f.dumpTs));
          expect(await h.repo.findAlerts({ type: "DUMP_UNROUTED", frameId: f.dumpId })).toHaveLength(1);
          // One alert event, published once, after commit.
          const alertEvents = h.published.flat().filter((e) => e.type === "alert" && e.alertType === "DUMP_UNROUTED");
          expect(alertEvents).toHaveLength(1);

          // The unique key is the second guard: raising again for the same Frame ID adds no row and no event.
          const events: AgentEvent[] = [];
          const [first] = await h.repo.findAlerts({ type: "DUMP_UNROUTED", frameId: f.dumpId });
          const again = await raiseDumpUnrouted(h.repo, {
            callSign: s.callSign, frameId: f.dumpId, sourceCode: s.source, destCode: s.dest, createdAt: new Date(f.dumpTs * 1000),
          }, events);
          expect(again).toBe(first!.id);
          expect(events).toEqual([]);
          expect(await h.repo.findAlerts({ type: "DUMP_UNROUTED" })).toHaveLength(1);
        },
      ),
      { numRuns: 100 },
    );
  }, 30_000); // property run; parallel load can exceed the 5 s default
});

describe("Property 16: A routed DUMPED_AT_HOPPER never raises an Unrouted Dump Alert", () => {
  it("Feature: haul-cubic-yards, Property 16: A routed DUMPED_AT_HOPPER never raises an Unrouted Dump Alert", async () => {
    // **Validates: Requirements 12.9**
    const routed = fc.record({
      callSign, source: anyQuarry, dest: anyPlant,
      loaded: fc.option(fc.record({ volume }), { nil: undefined }),
    });
    await fc.assert(
      fc.asyncProperty(routed, async (s) => {
        const h = harness();
        if (s.loaded) {
          await h.svc.ingest(haulFrame({
            callSign: s.callSign, status: StatusCode.LOADED, ts: T0, seq: 1, source: s.source, dest: s.dest,
            volumeTenths: s.loaded.volume,
          }), "RADIO", receivedAfter(T0));
        }
        const r = await h.svc.ingest(haulFrame({
          callSign: s.callSign, status: StatusCode.DUMPED_AT_HOPPER, ts: T0 + 60, seq: 2, source: s.source, dest: s.dest,
        }), "RADIO", receivedAfter(T0 + 60));
        expect(r).toMatchObject({ ok: true, outcome: "accepted" });
        expect(await h.repo.findAlerts({ type: "DUMP_UNROUTED" })).toEqual([]);
        expect(await allLog(h.repo)).toHaveLength(1); // booked, whatever the volume or its source
      }),
      { numRuns: 100 },
    );
  }, 30_000); // property run; parallel load can exceed the 5 s default
});
