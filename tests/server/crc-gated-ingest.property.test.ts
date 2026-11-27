import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { validateConfig, type SystemConfig } from "../../config/config-schema";
import { testConfig as systemConfig } from "../fixtures/test-config";
import { CRC_LEN, OFFSET, PROTOCOL_VERSION } from "../../src/protocol/constants";
import { crc16 } from "../../src/protocol/crc16";
import { encodeFrame } from "../../src/protocol/frame";
import { encodeBeaconPayload } from "../../src/protocol/beacon-payload";
import { encodeLoadedPayload } from "../../src/protocol/loaded-payload";
import { encodePourPayload } from "../../src/protocol/pour-payload";
import { DestinationCode, SourceCode, StatusCode, type StatusCodeValue } from "../../src/protocol/types";
import type { AgentEvent } from "../../src/server/agent/crew-agent";
import { InMemoryRepo } from "../../src/server/db/memory-repo";
import { IngestService } from "../../src/server/ingest/ingest-service";

const cfgResult = validateConfig(structuredClone(systemConfig) as SystemConfig);
if (!cfgResult.valid) throw new Error("default config invalid");
const config = { get: () => cfgResult.config };
const CALL_SIGNS = Object.keys(cfgResult.config.callSigns);

const T0 = 1_700_000_000;
const RECV = new Date((T0 + 100_000) * 1000);
const NUM_RUNS = 500;

function newSvc() {
  const repo = new InMemoryRepo();
  const published: AgentEvent[][] = [];
  const svc = new IngestService({ repo, config, publish: (e) => { published.push([...e]); } });
  return { repo, svc, published };
}
const snapshot = (repo: InMemoryRepo) => JSON.stringify((repo as unknown as { state: unknown }).state);

const header = (callSign: string, status: number, seq: number) => ({
  callSign, source: SourceCode.TAPANA_QTZ, destination: DestinationCode.CONCRETE_PLANT_1,
  lat: 10.6, lon: -61.5, timestamp: T0 + seq, seq, status: status as StatusCodeValue,
});

const ref = (id: number) => { const p = new Uint8Array(5); new DataView(p.buffer).setUint32(0, id, false); p[4] = 1; return p; };

type Kind = "LOADED" | "EN_ROUTE" | "DUMPED_AT_HOPPER" | "RETURNING" | "BEACON" | "ARRIVED" | "POUR_COMPLETE";
function buildValid(kind: Kind, callSign: string, seq: number, tenths: number): Uint8Array {
  switch (kind) {
    case "LOADED": return encodeFrame(header(callSign, StatusCode.LOADED, seq), encodeLoadedPayload({ tonnageTenths: tenths, scaleTicket: "ST-1" }));
    case "BEACON": return encodeFrame(header(callSign, StatusCode.POSITION_BEACON, seq),
      encodeBeaconPayload({ speedKmh: 40, headingDeg: 90, lastStatus: StatusCode.LOADED }));
    case "ARRIVED": return encodeFrame(header(callSign, StatusCode.ARRIVED_ON_SITE, seq), ref(tenths));
    case "POUR_COMPLETE": return encodeFrame(header(callSign, StatusCode.POUR_COMPLETE, seq),
      encodePourPayload({ ticketId: tenths, revision: 1, pouredTenths: 60, returnedTenths: 0, reasonCode: 0, signee: "Ann" }));
    default: return encodeFrame(header(callSign, StatusCode[kind], seq));
  }
}

const kindArb = fc.constantFrom<Kind>("LOADED", "EN_ROUTE", "DUMPED_AT_HOPPER", "RETURNING", "BEACON", "ARRIVED", "POUR_COMPLETE");
const frameArb = fc.record({
  kind: kindArb,
  callSign: fc.constantFrom(...CALL_SIGNS),
  seq: fc.integer({ min: 1, max: 0xffff }),
  tenths: fc.integer({ min: 50, max: 9000 }),
});
const corruptionArb = fc.oneof(
  fc.record({ how: fc.constant("bit" as const), pos: fc.nat(), bit: fc.integer({ min: 0, max: 7 }) }),
  fc.record({ how: fc.constant("byte" as const), pos: fc.nat(), val: fc.integer({ min: 1, max: 255 }) }),
  fc.record({ how: fc.constant("crc" as const), pos: fc.integer({ min: 0, max: CRC_LEN - 1 }), val: fc.integer({ min: 1, max: 255 }) }),
);

describe("CRC-gated ingest", () => {
  it("Feature: radio-kiro, Property 9: Ingest accepts a frame if and only if its CRC is valid (Req 3.13, 3.14, 3.17, 3.25, 3.26, 3.33, 12.11, 20.4, 20.5, 20.6) - corrupted frames", async () => {
    await fc.assert(
      fc.asyncProperty(frameArb, corruptionArb, async (f, c) => {
        const good = buildValid(f.kind, f.callSign, f.seq, f.tenths);
        const bad = good.slice();
        const pos = c.how === "crc" ? good.length - CRC_LEN + c.pos : c.pos % good.length;
        bad[pos] = c.how === "bit" ? bad[pos] ^ (1 << c.bit) : (bad[pos] ^ c.val) & 0xff;

        // keep only corruptions that leave the CRC invalid
        const stored = (bad[bad.length - 2] << 8) | bad[bad.length - 1];
        fc.pre(crc16(bad.subarray(0, bad.length - CRC_LEN)) !== stored);

        const { repo, svc, published } = newSvc();
        const before = snapshot(repo);
        const r = await svc.ingest(bad, "RADIO", RECV);
        expect(r.ok).toBe(false);
        if (r.ok) return;
        expect(r.status).toBe(400);
        // the version byte is checked before the CRC (frame.ts validation order)
        expect(r.field).toBe(pos === OFFSET.version && bad[0] !== PROTOCOL_VERSION ? "version" : "crc");
        expect(snapshot(repo)).toBe(before);
        expect(published).toEqual([]);

        // rejection does not poison deduplication
        const ok = await svc.ingest(good, "RADIO", RECV);
        expect(ok.ok).toBe(true);
        if (ok.ok) expect(ok.outcome).toBe("accepted");
      }),
      { numRuns: NUM_RUNS },
    );
  }, 30_000); // property run; parallel load can exceed the 5 s default

  it("Feature: radio-kiro, Property 9: Ingest accepts a frame if and only if its CRC is valid (Req 3.13, 3.14, 3.17, 3.25, 3.26, 3.33, 12.11, 20.4, 20.5, 20.6) - 0xC0, unlisted status and malformed 0xD0-0xD3 payloads", async () => {
    const listed: number[] = [0xa0, 0xa1, 0xa2, 0xa3, 0xb0, 0xc1, 0xd0, 0xd1, 0xd2, 0xd3];
    const unlisted = fc.integer({ min: 0, max: 255 }).filter((s) => !listed.includes(s)); // includes 0xC0
    const bytes = (min: number, max: number) => fc.uint8Array({ minLength: min, maxLength: max });
    const refBad = fc.integer({ min: 0, max: 40 }).filter((n) => n !== 5).chain((n) => bytes(n, n));
    const pourShort = fc.integer({ min: 0, max: 10 }).chain((n) => bytes(n, n));
    const pourTooLong = fc.integer({ min: 33, max: 120 }).chain((n) =>
      bytes(11 + n, 11 + n).map((b) => { b[10] = n; return b; }));
    const pourMismatch = fc.tuple(fc.integer({ min: 0, max: 32 }), fc.integer({ min: 0, max: 32 }))
      .filter(([n, extra]) => n !== extra)
      .chain(([n, extra]) => bytes(11 + extra, 11 + extra).map((b) => { b[10] = n; return b; }));
    const pourBadUtf8 = fc.integer({ min: 1, max: 32 }).chain((n) =>
      bytes(11 + n, 11 + n).map((b) => { b[10] = n; b[11] = 0xff; return b; }));

    const caseArb = fc.oneof(
      fc.tuple(unlisted, bytes(0, 40)).map(([status, p]) => ({ status, p, field: "status" })),
      fc.tuple(fc.constantFrom(0xd0, 0xd1, 0xd3), refBad).map(([status, p]) => ({ status, p, field: "payload" })),
      fc.tuple(fc.constant(0xd2), fc.oneof(pourShort, pourTooLong, pourMismatch, pourBadUtf8)).map(([status, p]) => ({ status, p, field: "payload" })),
    );

    await fc.assert(
      fc.asyncProperty(fc.constantFrom(...CALL_SIGNS), fc.integer({ min: 1, max: 0xffff }), caseArb, async (cs, seq, k) => {
        const frame = encodeFrame(header(cs, k.status, seq), k.p); // valid CRC, bad content
        expect(crc16(frame.subarray(0, frame.length - CRC_LEN))).toBe((frame[frame.length - 2] << 8) | frame[frame.length - 1]);
        const { repo, svc, published } = newSvc();
        const before = snapshot(repo);
        const r = await svc.ingest(frame, "INTERNET", RECV);
        expect(r.ok).toBe(false);
        if (r.ok) return;
        expect(r.status).toBe(400);
        expect(r.field).toBe(k.field);
        expect(snapshot(repo)).toBe(before);
        expect(published).toEqual([]);
      }),
      { numRuns: NUM_RUNS },
    );
  }, 30_000); // property run; parallel load can exceed the 5 s default
});
