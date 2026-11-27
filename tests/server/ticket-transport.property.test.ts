import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { validateConfig, type SystemConfig } from "../../config/config-schema";
import { testConfig as systemConfig } from "../fixtures/test-config";
import { InMemoryRepo } from "../../src/server/db/memory-repo";
import { VolumeReportService } from "../../src/server/reports/volume-report";
import { SyncHub } from "../../src/server/sync/sync-hub";
import type { StationMessage } from "../../src/server/sync/messages";
import { TicketDownlinkSender, type SchedulerPort, type StationChannel } from "../../src/server/tickets/downlink-sender";
import { chooseTransport, presenceActive, TicketPushQueue, type DeliveryTransport } from "../../src/server/tickets/presence";
import { TicketService } from "../../src/server/tickets/ticket-service";

// Feature: radio-kiro, Property 32: Ticket transport choice
// **Validates: Requirements 32.2, 32.5, 32.9**

const base = validateConfig(structuredClone(systemConfig) as SystemConfig);
if (!base.valid) throw new Error("default config invalid");

const T0 = new Date("2025-01-01T10:00:00.000Z").getTime();
const CALLS = ["TM-01", "DMP-02", "MIX-03"] as const;

/** Oracle from the spec text (Req 32.2, 32.4, 32.5): internet iff presence and previous attempt was not internet. */
const oracleChoice = (presence: boolean, prev: DeliveryTransport | undefined): DeliveryTransport =>
  presence && prev !== "INTERNET" ? "INTERNET" : "VHF";

describe("Property 32: Ticket transport choice", () => {
  it("chooseTransport matches the oracle for every presence and previous attempt", () => {
    fc.assert(
      fc.property(fc.boolean(), fc.constantFrom<DeliveryTransport | undefined>(undefined, "INTERNET", "VHF"), (presence, previous) => {
        expect(chooseTransport({ presence, previous })).toBe(oracleChoice(presence, previous));
      }),
      { numRuns: 100 },
    );
  });

  type Op =
    | { t: "open"; c: number } | { t: "close"; c: number; k: number }
    | { t: "poll"; c: number } | { t: "adv"; ms: number };
  const opArb: fc.Arbitrary<Op> = fc.oneof(
    fc.record({ t: fc.constant("open" as const), c: fc.nat(2) }),
    fc.record({ t: fc.constant("close" as const), c: fc.nat(2), k: fc.nat(5) }),
    fc.record({ t: fc.constant("poll" as const), c: fc.nat(2) }),
    fc.record({ t: fc.constant("adv" as const), ms: fc.oneof(fc.integer({ min: 0, max: 5000 }), fc.integer({ min: 0, max: 300_000 })) }),
  );

  it("presence (hub and presenceActive) matches the oracle per call sign, with an inclusive 2 x poll interval window", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 120 }), fc.array(opArb, { maxLength: 60 }), (pollSec, ops) => {
        const clock = { ms: T0 };
        const repo = new InMemoryRepo();
        const hub = new SyncHub({
          repo, volumeReport: new VolumeReportService(repo, () => 0), subscribe: () => () => undefined,
          getOffsetMinutes: () => 0, getPollIntervalSec: () => pollSec, now: () => new Date(clock.ms),
        });
        const windowMs = 2 * pollSec * 1000;
        const open: Array<Array<() => void>> = CALLS.map(() => []);
        const openCount = [0, 0, 0];
        const lastPoll: Array<number | undefined> = [undefined, undefined, undefined];
        const check = () => {
          CALLS.forEach((cs, i) => {
            const expected = openCount[i] > 0 || (lastPoll[i] !== undefined && clock.ms - lastPoll[i]! <= windowMs);
            expect(hub.hasPresence(cs), `${cs} @${clock.ms}`).toBe(expected);
            expect(presenceActive({ sse: openCount[i], lastPollAt: lastPoll[i] ?? 0 }, clock.ms, pollSec)).toBe(expected);
          });
        };
        check();
        for (const op of ops) {
          if (op.t === "open") { open[op.c].push(hub.openPresence(CALLS[op.c])); openCount[op.c]++; }
          else if (op.t === "close") {
            if (open[op.c].length > 0) {
              const [fn] = open[op.c].splice(op.k % open[op.c].length, 1);
              fn(); fn(); // a second close does nothing
              openCount[op.c]--;
            }
          } else if (op.t === "poll") { hub.recordPoll(CALLS[op.c]); lastPoll[op.c] = clock.ms; }
          else clock.ms += op.ms;
          check();
        }
        // exact boundary: a poll exactly 2 x interval ago counts, one millisecond more does not
        const probe = new SyncHub({
          repo, volumeReport: new VolumeReportService(repo, () => 0), subscribe: () => () => undefined,
          getOffsetMinutes: () => 0, getPollIntervalSec: () => pollSec, now: () => new Date(clock.ms),
        });
        probe.recordPoll("X", new Date(clock.ms));
        expect(probe.hasPresence("X", new Date(clock.ms + windowMs))).toBe(true);
        expect(probe.hasPresence("X", new Date(clock.ms + windowMs + 1))).toBe(false);
      }),
      { numRuns: 100 },
    );
  });

  it("a VHF attempt with no Transmit Station or no audio permission is recorded as failed and counts toward the maximum (Req 32.9)", async () => {
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 1, max: 6 }), fc.boolean(), async (max, hasStation) => {
        const config = { get: () => ({ ...base.config, tickets: { ...base.config.tickets, maxAttempts: max } }) };
        const clock = { ms: T0 };
        const sent: StationMessage[] = [];
        const station: StationChannel = {
          get: () => (hasStation ? { audioGranted: false } : undefined),
          send: (m) => (sent.push(m), true), onReport: () => () => undefined,
        };
        const scheduler: SchedulerPort = { schedule: () => undefined, cancel: () => undefined, onStart: () => undefined };
        const repo = new InMemoryRepo();
        const sender = new TicketDownlinkSender({
          repo, config, scheduler, station, internet: new TicketPushQueue(), presence: { hasPresence: () => false },
          publish: () => undefined, now: () => new Date(clock.ms), defer: () => undefined,
        });
        const svc = new TicketService({ repo, config, now: () => new Date(clock.ms) });
        sender.attach(svc);
        const created = await svc.create({
          callSign: "TM-01", customer: "Acme Builders", jobSite: "Chaguanas Site", siteLat: 10.5, siteLon: -61.4,
          mixDesign: "M25", volumeM3: 6, batchTime: "2025-01-01T08:30:00Z", notes: "Gate B",
        });
        if (!created.ok) throw new Error("create failed");
        const id = created.value.ticketId;
        await sender.runAttempt(id, "START");
        for (let n = 1; n < max; n++) { clock.ms += 60_000; await sender.runAttempt(id, "TIMER"); }
        let attempts = await repo.listDeliveryAttempts(id, 1);
        expect(attempts).toHaveLength(max);
        for (const a of attempts) { expect(a.transport).toBe("VHF"); expect(a.result).toBe("FAILED_NO_STATION"); }
        expect(sent.filter((m) => m.type === "tx.cmd")).toHaveLength(0);
        // every failed attempt counted: the next due attempt is the UNDELIVERED step
        await sender.runAttempt(id, "TIMER");
        attempts = await repo.listDeliveryAttempts(id, 1);
        expect(attempts).toHaveLength(max);
        const t = await repo.transaction((r) => r.lockTicketLatest(id));
        expect(t?.attemptCount).toBe(max);
        expect(t?.deliveryState).toBe("UNDELIVERED");
      }),
      { numRuns: 100 },
    );
  });
});
