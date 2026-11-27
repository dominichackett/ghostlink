import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { validateConfig, type SystemConfig } from "../../config/config-schema";
import { testConfig as systemConfig } from "../fixtures/test-config";
import { encodeFrame, parseFrame, type ParsedFrame } from "../../src/protocol/frame";
import { DestinationCode, SourceCode, StatusCode } from "../../src/protocol/types";
import { applyFrame, type AgentEvent } from "../../src/server/agent/crew-agent";
import { fireHydrationTimer, onHydrationLoaded } from "../../src/server/agent/hydration";
import type { NewTicket } from "../../src/server/db/agent-repo";
import { InMemoryRepo } from "../../src/server/db/memory-repo";

const v = validateConfig(structuredClone(systemConfig) as SystemConfig);
if (!v.valid) throw new Error("default config invalid");
const cfg = v.config;
const config = { get: () => cfg };
const MAX = cfg.hydration.maxConcreteAgeMin * 60;
const WARN = cfg.hydration.warningThresholdMin * 60;
const T0 = 1_700_000_000;
const MIX = "MIX-01";
const at = (s: number) => new Date(s * 1000);

const ticket = (ticketId: number, batch: number, status: NewTicket["ticketStatus"]): NewTicket => ({
  ticketId, revision: 1, action: "ISSUE", callSign: MIX, customer: "KAMAL", jobSite: "ARIMA", siteLat: 10.6, siteLon: -61.3,
  mixDesign: "C25", volumeTenths: 60, batchTime: at(batch), batchingPlant: null, notes: "", ticketStatus: status,
  deliveryState: "DELIVERED", createdAt: at(batch),
});

const statusArb = fc.constantFrom<NewTicket["ticketStatus"]>("CREATED", "SENT", "ACKNOWLEDGED");
const ticketsArb = fc.array(
  fc.record({ offset: fc.integer({ min: -2 * MAX, max: 600 }), status: statusArb }), { maxLength: 6 },
);

describe("Hydration expiry", () => {
  // Feature: radio-kiro, Property 23: Hydration expiry derives from the batch time or the load time
  // **Validates: Requirements 11.1, 11.3, 11.4, 11.5, 11.8, 11.9, 36.4**
  it("Feature: radio-kiro, Property 23: Hydration expiry derives from the batch time or the load time", async () => {
    await fc.assert(
      fc.asyncProperty(
        ticketsArb,
        fc.integer({ min: 0, max: 3 * MAX }),
        fc.array(fc.integer({ min: 0, max: 3 * MAX }), { maxLength: 8 }),
        fc.boolean(),
        fc.option(fc.integer({ min: 0, max: 3 * MAX }), { nil: undefined }),
        async (tickets, processDelay, tickDeltas, cancelFirst, cancelAfter) => {
          const repo = new InMemoryRepo();
          let id = 1;
          for (const t of tickets) await repo.insertTicket(ticket(id++, T0 + t.offset, t.status));
          const now = T0 + processDelay;
          const events: AgentEvent[] = [];
          const timer = await onHydrationLoaded(repo, cfg, MIX, at(T0), at(now), events);

          // Computed expiry.
          const qualifying = tickets.filter((t) => t.status !== "CREATED" && t.offset <= 0).map((t) => t.offset);
          const base = qualifying.length ? Math.max(...qualifying) : 0;
          const expiry = T0 + base + MAX;
          expect(timer!.expiresAt).toEqual(at(expiry));

          // Immediate events.
          const left = expiry - now;
          const types = async () => (await repo.findAlerts({})).map((a) => a.type);
          if (left <= 0) expect(await types()).toEqual(["HYDRATION_EXPIRY"]);
          else if (left <= WARN) expect(await types()).toEqual(["HYDRATION_WARNING"]);
          else expect(await types()).toEqual([]);

          // DUMPED_AT_HOPPER leaves the timer unchanged.
          const before = await repo.getHydration(MIX);
          const raw = encodeFrame({
            callSign: MIX, source: SourceCode.TAPANA_QTZ, destination: DestinationCode.CONCRETE_PLANT_1,
            status: StatusCode.DUMPED_AT_HOPPER, lat: 10.6, lon: -61.5, timestamp: now + 1, seq: 7,
          }, new Uint8Array(0));
          const parsed = parseFrame(raw, { mode: "ingest" });
          if (!parsed.ok) throw new Error("parse failed");
          await repo.transaction((r) => applyFrame(parsed as unknown as ParsedFrame, {
            repo: r, config, raw, channel: "RADIO", receivedAt: at(now + 1), events: [],
          }));
          expect(await repo.getHydration(MIX)).toEqual(before);

          // Arbitrary tick sequence, with an optional POUR_COMPLETE (cancel) before the expiry time.
          const ticks = [...tickDeltas].sort((a, b) => a - b).map((d) => now + d);
          let cancelled = false;
          const cancelTime = cancelFirst ? now : cancelAfter === undefined ? undefined : now + cancelAfter;
          const fired: string[] = [];
          for (const tk of ticks) {
            if (!cancelled && cancelTime !== undefined && cancelTime <= tk) {
              if (cancelTime < expiry) await repo.cancelHydration(MIX);
              cancelled = true;
            }
            fired.push(await fireHydrationTimer(repo, MIX, at(tk), []));
          }
          if (!cancelled && cancelTime !== undefined && cancelTime < expiry) await repo.cancelHydration(MIX);

          const all = await types();
          expect(all.filter((t) => t === "HYDRATION_EXPIRY").length).toBeLessThanOrEqual(1);
          expect(all.filter((t) => t === "HYDRATION_WARNING").length).toBeLessThanOrEqual(1);
          // Expiry wins: no warning is written after the expiry.
          const ei = all.indexOf("HYDRATION_EXPIRY");
          if (ei >= 0) expect(all.indexOf("HYDRATION_WARNING")).toBeLessThan(ei === 0 ? 0 : ei + 0);

          // Cancelled before expiry: no event after the cancellation tick.
          if (cancelTime !== undefined && cancelTime < expiry && (await repo.getHydration(MIX))!.state === "CANCELLED") {
            const lateFired = ticks.map((tk, i) => ({ tk, f: fired[i] })).filter((x) => x.tk >= cancelTime && x.f !== "NONE");
            expect(lateFired).toEqual([]);
          }
          // Expiry is written exactly once when it was reached without a cancel before it.
          const reached = Math.max(now, ...ticks) >= expiry;
          if (reached && !(cancelTime !== undefined && cancelTime < expiry && cancelTime <= Math.max(now, ...ticks))) {
            expect(all.filter((t) => t === "HYDRATION_EXPIRY")).toHaveLength(1);
          }
        },
      ),
      { numRuns: 200 },
    );
  }, 30_000); // property run takes 2-4 s alone; parallel workers can exceed the 5 s default
});
