import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { withHaulUnitCutoverAt } from "../fixtures/test-config";
import { DestinationCode, SourceCode, StatusCode } from "../../src/protocol/types";
import {
  allLog, baseConfig, frameIdOf, haulFrame, harness, receivedAfter, stockpiles, T0,
} from "./haul-ingest-helpers";

const CUTOVER = T0 + 10_000;
const cfg = withHaulUnitCutoverAt(baseConfig, CUTOVER);

const PLANTS = [
  DestinationCode.BLOCK_PLANT, DestinationCode.CONCRETE_PLANT_1, DestinationCode.CONCRETE_PLANT_2,
  DestinationCode.CONCRETE_PLANT_3, DestinationCode.CONCRETE_PLANT_4, DestinationCode.CONCRETE_PLANT_5,
];

const scenario = fc.record({
  callSign: fc.constantFrom("TD-01", "TD-02", "TD-03"),
  source: fc.constantFrom<number>(SourceCode.TAPANA_QTZ, SourceCode.MARACAS_LMS),
  dest: fc.constantFrom<number>(...PLANTS),
  /** The pre-cutover LOADED frame is stamped 1 to 9999 s before the cutover. */
  loadedBefore: fc.integer({ min: 1, max: 9_999 }),
  /** The dump arrives after the cutover, as a frame left in an Outbox would (Req 9.7). */
  dumpAfter: fc.integer({ min: 0, max: 5_000 }),
  /** In-bounds, out-of-bounds or empty: the pre-cutover rule comes first in every case. */
  volume: fc.option(fc.integer({ min: 0, max: 0xffff }), { nil: undefined }),
  /** An ordinary trip after the cutover, which must book normally. */
  later: fc.option(
    fc.record({ volume: fc.integer({ min: 80, max: 240 }), source: fc.constantFrom<number>(SourceCode.TAPANA_QTZ, SourceCode.MARACAS_LMS) }),
    { nil: undefined },
  ),
});

type Scenario = typeof scenario extends fc.Arbitrary<infer T> ? T : never;

async function play(s: Scenario, withPreCutoverPair: boolean) {
  const h = harness(cfg);
  if (withPreCutoverPair) {
    const loadedTs = CUTOVER - s.loadedBefore;
    const dumpTs = CUTOVER + s.dumpAfter;
    await h.svc.ingest(
      haulFrame({ callSign: s.callSign, status: StatusCode.LOADED, ts: loadedTs, seq: 1, source: s.source, dest: s.dest, volumeTenths: s.volume }),
      "RADIO", receivedAfter(dumpTs),
    );
    await h.svc.ingest(
      haulFrame({ callSign: s.callSign, status: StatusCode.DUMPED_AT_HOPPER, ts: dumpTs, seq: 2, source: s.source, dest: s.dest }),
      "RADIO", receivedAfter(dumpTs),
    );
  }
  if (s.later) {
    const ts = CUTOVER + 6_000;
    await h.svc.ingest(
      haulFrame({ callSign: s.callSign, status: StatusCode.LOADED, ts, seq: 3, source: s.later.source, volumeTenths: s.later.volume }),
      "RADIO", receivedAfter(ts + 1),
    );
    await h.svc.ingest(
      haulFrame({ callSign: s.callSign, status: StatusCode.DUMPED_AT_HOPPER, ts: ts + 1, seq: 4, source: s.later.source }),
      "RADIO", receivedAfter(ts + 1),
    );
  }
  return h;
}

describe("Property 8: Pre-cutover LOADED frame adds nothing and is flagged", () => {
  it("Feature: haul-cubic-yards, Property 8: Pre-cutover LOADED frame adds nothing and is flagged", async () => {
    // **Validates: Requirements 2.5, 4.4, 4.5, 5.2, 6.1**
    // The reference run has every frame except the pre-cutover LOADED/DUMPED_AT_HOPPER pair.
    await fc.assert(
      fc.asyncProperty(scenario, async (s) => {
        const run = await play(s, true);
        const reference = await play(s, false);

        // The Haul Log and every Stockpile equal the run without the pair (Req 4.5, 5.2, 6.1).
        // Row ids differ only because the run stored one more frame row first, so they are left out.
        const entries = async (h: typeof run) => (await allLog(h.repo)).map(({ id: _id, ...rest }) => rest);
        expect(await entries(run)).toEqual(await entries(reference));
        expect(await stockpiles(run.repo)).toEqual(await stockpiles(reference.repo));

        // The frames were accepted and stored (Req 2.5).
        const loadedId = frameIdOf(s.callSign, 1, CUTOVER - s.loadedBefore);
        expect(await run.repo.getFrameByFrameId(loadedId)).toMatchObject({ volumeInBounds: null });
        expect(await run.repo.getFrameByFrameId(frameIdOf(s.callSign, 2, CUTOVER + s.dumpAfter))).toBeDefined();

        // Exactly one Haul Review Alert names the LOADED frame, states the cutover, and stays unresolved and unlinked.
        const alerts = await run.repo.findAlerts({ type: "TONNAGE_REVIEW" });
        expect(alerts).toHaveLength(1);
        expect(alerts[0]).toMatchObject({
          frameId: loadedId, callSign: s.callSign, status: "ACTIVE", tonnageLogId: null, detail: { preCutover: true },
        });

        // No Haul Review or Unrouted Dump Alert exists for the later trip.
        expect(await run.repo.findAlerts({ type: "DUMP_UNROUTED" })).toEqual([]);
      }),
      { numRuns: 100 },
    );
  }, 30_000); // property run; parallel load can exceed the 5 s default

  it("publishes no tonnage or inventory event for the pre-cutover dump (Req 4.5)", async () => {
    const h = harness(cfg);
    await h.svc.ingest(haulFrame({ status: StatusCode.LOADED, ts: CUTOVER - 60, seq: 1, volumeTenths: 200 }), "RADIO", receivedAfter(CUTOVER));
    await h.svc.ingest(haulFrame({ status: StatusCode.DUMPED_AT_HOPPER, ts: CUTOVER + 1, seq: 2 }), "RADIO", receivedAfter(CUTOVER));
    const types = h.published.flat().map((e) => e.type);
    expect(types).not.toContain("tonnage");
    expect(types).not.toContain("inventory");
    expect(types).toContain("alert");
  });
});
