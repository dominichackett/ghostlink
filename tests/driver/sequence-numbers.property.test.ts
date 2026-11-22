import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { FrameAssembler } from "../../src/driver/frame-assembler";
import type { FixSource, GpsFix } from "../../src/driver/geo-service";
import { SessionStore, seqKey } from "../../src/driver/session-store";
import { StatusCode } from "../../src/protocol/types";
import { memoryStorage } from "./memory-storage";

const NOW = 1_700_000_000_000;
const FIX: GpsFix = { lat: 10.65, lon: -61.5, speedKmh: 42, headingDeg: 90, timestampMs: NOW };
const SIGNS = ["RM-07", "DT-12", "RM-09"];
const POUR = { ticketId: 10482, revision: 1, pouredTenths: 60, returnedTenths: 10, reasonCode: 3, signee: "A. Ramkissoon" };

type Kind = "status" | "loaded" | "ref" | "pour" | "pourAgain" | "ack" | "beacon" | "beaconNoFix" | "beaconStale";
type Op = { kind: Kind; cs: number } | { kind: "reload" };

const opArb: fc.Arbitrary<Op> = fc.oneof(
  { weight: 1, arbitrary: fc.constant<Op>({ kind: "reload" }) },
  {
    weight: 9,
    arbitrary: fc.record({
      kind: fc.constantFrom<Kind>("status", "loaded", "ref", "pour", "pourAgain", "ack", "beacon", "beaconNoFix", "beaconStale"),
      cs: fc.nat(SIGNS.length - 1),
    }),
  },
);

// Feature: radio-kiro, Property 36: Sequence numbers are unique per call sign
describe("Property 36: Sequence numbers are unique per call sign", () => {
  it("increase by 1 modulo 65536 per frame per call sign, across reloads and wraparound", async () => {
    // **Validates: Requirements 3.12, 3.32, 5.9, 22.6, 33.14, 35.14**
    await fc.assert(
      fc.asyncProperty(
        fc.array(opArb, { minLength: 1, maxLength: 60 }),
        fc.array(fc.constantFrom(0, 1, 2, 30, 65530, 65534, 65535), { minLength: 3, maxLength: 3 }),
        async (ops, seeds) => {
          const storage = memoryStorage();
          SIGNS.forEach((cs, i) => storage.setItem(seqKey(cs), String(seeds[i])));
          let fixMode: "fix" | "none" | "stale" = "fix";
          const geo: FixSource = {
            getFix: async () => (fixMode === "none" ? null : FIX),
            latestFix: () => (fixMode === "none" ? null : FIX),
            isStale: () => fixMode !== "fix",
          };
          const make = () => {
            const session = new SessionStore(storage);
            return { session, asm: new FrameAssembler({ session, geo, now: () => NOW }) };
          };
          let { session, asm } = make();
          const expected: number[] = [...seeds];
          const ids = new Map<string, Set<string>>(SIGNS.map((cs) => [cs, new Set()]));
          const issued = new Map<string, number[]>(SIGNS.map((cs) => [cs, []]));

          for (const op of ops) {
            if (op.kind === "reload") {
              ({ session, asm } = make());
              continue;
            }
            const cs = SIGNS[op.cs];
            session.setCallSign(cs);
            fixMode = op.kind === "beaconNoFix" ? "none" : op.kind === "beaconStale" ? "stale" : "fix";
            const before = SIGNS.map((s) => session.peekSeq(s));
            let f;
            switch (op.kind) {
              case "status": f = await asm.buildStatus(StatusCode.EN_ROUTE); break;
              case "loaded": f = await asm.buildLoaded(); break;
              case "ref": f = await asm.buildTicketRef(StatusCode.POUR_STARTED, { ticketId: 1, revision: 1 }); break;
              case "pour":
              case "pourAgain": f = await asm.buildPourComplete(POUR); break;
              case "ack": f = await asm.buildTicketAck({ ticketId: 1, revision: 1 }); break;
              default: f = asm.buildBeacon({ lastStatus: 0 });
            }
            const after = SIGNS.map((s) => session.peekSeq(s));
            if (f === null) {
              // A skipped beacon consumes no number.
              expect(after).toEqual(before);
              continue;
            }
            expected[op.cs] = (expected[op.cs] + 1) % 65536;
            expect(f.seq).toBe(expected[op.cs]);
            // Other call signs are unaffected.
            after.forEach((v, i) => expect(v).toBe(i === op.cs ? expected[i] : before[i]));
            expect(ids.get(cs)!.has(f.frameId)).toBe(false);
            ids.get(cs)!.add(f.frameId);
            issued.get(cs)!.push(f.seq);
          }
          for (const list of issued.values()) expect(new Set(list).size).toBe(list.length);
        },
      ),
      { numRuns: 200 },
    );
  });

  it("issues 65536 distinct numbers per call sign, then wraps to the first (65535 then 0)", () => {
    const store = new SessionStore(memoryStorage());
    const seen = new Set<number>();
    for (let i = 0; i < 65536; i++) seen.add(store.nextSeq("RM-07"));
    expect(seen.size).toBe(65536);
    expect(store.peekSeq("RM-07")).toBe(0);
    expect(store.nextSeq("RM-07")).toBe(1);
  });
});
