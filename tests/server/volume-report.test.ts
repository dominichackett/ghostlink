import { describe, it, expect } from "vitest";
import { InMemoryRepo } from "../../src/server/db/memory-repo";
import {
  operationalDayBounds, operationalDayKey, operationalDayKeys, operationalDayStart,
} from "../../src/server/reports/operational-day";
import {
  summarizeVolumes, VolumeReportService, UNASSIGNED_PLANT, UNKNOWN_CUSTOMER,
} from "../../src/server/reports/volume-report";
import { operationalDayBounds as inventoryBounds } from "../../src/server/agent/inventory";

const OFFSET = -240;
const iso = (s: string) => new Date(s);

describe("operational day (Req 39.2)", () => {
  it("starts at local midnight for the configured offset and ends 24 h later", () => {
    const { start, end } = operationalDayBounds(iso("2024-03-10T03:30:00Z"), OFFSET); // 23:30 local on 9 March
    expect(start.toISOString()).toBe("2024-03-09T04:00:00.000Z");
    expect(end.toISOString()).toBe("2024-03-10T04:00:00.000Z");
    expect(operationalDayKey(iso("2024-03-10T03:30:00Z"), OFFSET)).toBe("2024-03-09");
  });

  it("puts the instant before the boundary in the old day and the boundary itself in the new day", () => {
    expect(operationalDayKey(iso("2024-03-10T03:59:59.999Z"), OFFSET)).toBe("2024-03-09");
    expect(operationalDayKey(iso("2024-03-10T04:00:00.000Z"), OFFSET)).toBe("2024-03-10");
  });

  it("follows a different configured offset and round-trips a day key", () => {
    expect(operationalDayKey(iso("2024-03-10T03:30:00Z"), 0)).toBe("2024-03-10");
    expect(operationalDayKey(iso("2024-03-10T03:30:00Z"), 120)).toBe("2024-03-10");
    expect(operationalDayStart("2024-03-10", OFFSET).toISOString()).toBe("2024-03-10T04:00:00.000Z");
    expect(operationalDayStart("2024-03-10", 120).toISOString()).toBe("2024-03-09T22:00:00.000Z");
  });

  it("lists the days of an inclusive range and nothing for an inverted range", () => {
    expect(operationalDayKeys(iso("2024-03-09T10:00:00Z"), iso("2024-03-11T10:00:00Z"), OFFSET))
      .toEqual(["2024-03-09", "2024-03-10", "2024-03-11"]);
    expect(operationalDayKeys(iso("2024-03-11T10:00:00Z"), iso("2024-03-09T10:00:00Z"), OFFSET)).toEqual([]);
  });

  it("is the same function the tonnage rule uses", () => {
    expect(inventoryBounds).toBe(operationalDayBounds);
  });
});

describe("summarizeVolumes (Req 39.2, 39.3, 40.7)", () => {
  const e = (at: string, o: number, p: number | null, r: number | null, plant: string | null, customer: string | null, cents = 0) => ({
    pourCompleteAt: iso(at), orderedTenths: o, pouredTenths: p, returnedTenths: r, plant, customer, siteDemurrageCents: cents,
  });

  it("returns no days for no entries and a zero day when the day is requested", () => {
    expect(summarizeVolumes([], OFFSET)).toEqual({ days: [], siteDemurrageCents: 0 });
    const r = summarizeVolumes([], OFFSET, ["2024-03-10"]);
    expect(r.days).toEqual([{
      day: "2024-03-10", byPlant: [], byCustomer: [],
      totals: { orderedTenths: 0, pouredTenths: 0, returnedTenths: 0, pours: 0 }, siteDemurrageCents: 0,
    }]);
  });

  it("splits entries at the boundary and sums per plant, per customer and in total", () => {
    const r = summarizeVolumes([
      e("2024-03-10T03:59:59.999Z", 60, 55, 5, "CONCRETE_PLANT_1", "Acme"), // 9 March
      e("2024-03-10T04:00:00.000Z", 60, 60, 0, "CONCRETE_PLANT_1", "Acme", 250), // 10 March
      e("2024-03-10T09:00:00.000Z", 40, 35, 5, null, "Beta", 100),
      e("2024-03-10T10:00:00.000Z", 30, 30, null, "CONCRETE_PLANT_2", "Acme"),
    ], OFFSET);
    expect(r.days.map((d) => d.day)).toEqual(["2024-03-09", "2024-03-10"]);
    const [d9, d10] = r.days;
    expect(d9!.totals).toEqual({ orderedTenths: 60, pouredTenths: 55, returnedTenths: 5, pours: 1 });
    expect(d10!.totals).toEqual({ orderedTenths: 130, pouredTenths: 125, returnedTenths: 5, pours: 3 });
    expect(d10!.byPlant).toEqual([
      { key: "CONCRETE_PLANT_1", orderedTenths: 60, pouredTenths: 60, returnedTenths: 0, pours: 1 },
      { key: "CONCRETE_PLANT_2", orderedTenths: 30, pouredTenths: 30, returnedTenths: 0, pours: 1 },
      { key: UNASSIGNED_PLANT, orderedTenths: 40, pouredTenths: 35, returnedTenths: 5, pours: 1 },
    ]);
    expect(d10!.byCustomer.map((c) => [c.key, c.orderedTenths, c.pouredTenths, c.returnedTenths]))
      .toEqual([["Acme", 90, 90, 0], ["Beta", 40, 35, 5]]);
    expect(d10!.siteDemurrageCents).toBe(350);
    expect(r.siteDemurrageCents).toBe(350);
  });

  it("skips entries with no pour complete time and groups an unknown ticket", () => {
    const r = summarizeVolumes([
      { pourCompleteAt: null, orderedTenths: 99, pouredTenths: null, returnedTenths: null },
      { pourCompleteAt: iso("2024-03-10T12:00:00Z"), orderedTenths: 10, pouredTenths: 10, returnedTenths: 0 },
    ], OFFSET);
    expect(r.days).toHaveLength(1);
    expect(r.days[0]!.byPlant[0]!.key).toBe(UNASSIGNED_PLANT);
    expect(r.days[0]!.byCustomer[0]!.key).toBe(UNKNOWN_CUSTOMER);
  });
});

describe("VolumeReportService (Req 39.2, 39.3, 39.4, 40.7)", () => {
  const T0 = iso("2024-03-10T00:00:00Z");
  const ticket = (ticketId: number, customer: string, plant?: "CONCRETE_PLANT_1" | "CONCRETE_PLANT_2") => ({
    ticketId, revision: 1, action: "ISSUE" as const, callSign: "RM1", customer, jobSite: "j", siteLat: 10, siteLon: -61,
    mixDesign: "M25", volumeTenths: 60, batchTime: T0, ticketStatus: "COMPLETED" as const,
    deliveryState: "DELIVERED" as const, createdAt: T0, ...(plant ? { batchingPlant: plant } : {}),
  });
  async function seed(repo: InMemoryRepo) {
    await repo.insertTicket(ticket(1, "Acme", "CONCRETE_PLANT_1"));
    await repo.insertTicket(ticket(2, "Beta"));
    await repo.insertTicket(ticket(3, "Acme", "CONCRETE_PLANT_1"));
    await repo.upsertPour({ ticketId: 1, at: T0, callSign: "RM1", orderedTenths: 60, pouredTenths: 55, returnedTenths: 5, pourCompleteAt: iso("2024-03-10T03:59:59.999Z") });
    await repo.upsertPour({ ticketId: 2, at: T0, callSign: "RM1", orderedTenths: 40, pouredTenths: 40, returnedTenths: 0, pourCompleteAt: iso("2024-03-10T04:00:00.000Z") });
    await repo.upsertPour({ ticketId: 3, at: T0, callSign: "RM1", orderedTenths: 60, pouredTenths: 60, returnedTenths: 0, pourCompleteAt: iso("2024-03-10T18:00:00Z") });
    await repo.upsertSiteDemurrage({ ticketId: 2, at: T0, callSign: "RM1", loadingSite: "J", freeMinutes: 30, waitSeconds: 2400, excessMinutes: 10, chargeCents: 500 });
  }

  it("sums the day containing a time, with the boundary frames on their own sides", async () => {
    const repo = new InMemoryRepo();
    await seed(repo);
    const svc = new VolumeReportService(repo, () => OFFSET);
    const d9 = await svc.summaryForDay(iso("2024-03-10T03:00:00Z"));
    expect(d9.day).toBe("2024-03-09");
    expect(d9.totals).toEqual({ orderedTenths: 60, pouredTenths: 55, returnedTenths: 5, pours: 1 });
    const d10 = await svc.summaryToday(iso("2024-03-10T20:00:00Z"));
    expect(d10.day).toBe("2024-03-10");
    expect(d10.totals).toEqual({ orderedTenths: 100, pouredTenths: 100, returnedTenths: 0, pours: 2 });
    expect(d10.byPlant.map((p) => p.key)).toEqual(["CONCRETE_PLANT_1", UNASSIGNED_PLANT]);
    expect(d10.byCustomer.map((c) => [c.key, c.orderedTenths])).toEqual([["Acme", 60], ["Beta", 40]]);
    expect(d10.siteDemurrageCents).toBe(500);
  });

  it("uses the corrected Pour Record values, not the driver values (Req 38.1)", async () => {
    const repo = new InMemoryRepo();
    await seed(repo);
    const svc = new VolumeReportService(repo, () => OFFSET);
    expect((await svc.summaryForDay(iso("2024-03-10T03:00:00Z"))).totals.pouredTenths).toBe(55);
    await repo.upsertPour({ ticketId: 1, at: T0, pouredTenths: 58, returnedTenths: 2, corrected: true });
    const after = await svc.summaryForDay(iso("2024-03-10T03:00:00Z"));
    expect(after.totals).toMatchObject({ pouredTenths: 58, returnedTenths: 2 });
  });

  it("returns every day of the range including empty days, and the total Site Demurrage", async () => {
    const repo = new InMemoryRepo();
    await seed(repo);
    const svc = new VolumeReportService(repo, () => OFFSET);
    const r = await svc.report(iso("2024-03-08T12:00:00Z"), iso("2024-03-10T12:00:00Z"));
    expect(r.days.map((d) => d.day)).toEqual(["2024-03-08", "2024-03-09", "2024-03-10"]);
    expect(r.days[0]!.totals.pours).toBe(0);
    expect(r.days[0]!.byPlant).toEqual([]);
    expect(r.days.map((d) => d.totals.pours)).toEqual([0, 1, 2]);
    expect(r.siteDemurrageCents).toBe(500);
    expect(await svc.report(iso("2024-03-11T00:00:00Z"), iso("2024-03-10T00:00:00Z"))).toEqual({ days: [], siteDemurrageCents: 0 });
  });

  it("returns a zero summary for an empty day", async () => {
    const svc = new VolumeReportService(new InMemoryRepo(), () => OFFSET);
    const d = await svc.summaryToday(iso("2024-03-10T12:00:00Z"));
    expect(d).toMatchObject({ day: "2024-03-10", byPlant: [], byCustomer: [], siteDemurrageCents: 0 });
    expect(d.totals.pours).toBe(0);
  });

  it("applies a changed offset at once", async () => {
    const repo = new InMemoryRepo();
    await seed(repo);
    let off = OFFSET;
    const svc = new VolumeReportService(repo, () => off);
    expect((await svc.summaryForDay(iso("2024-03-10T12:00:00Z"))).totals.pours).toBe(2);
    off = 0; // day is now 10 March UTC: tickets 1 and 2 and 3 all complete on the 10th
    expect((await svc.summaryForDay(iso("2024-03-10T12:00:00Z"))).totals.pours).toBe(3);
  });

  it("lists pours and returned concrete newest first with filters and paging (Req 40.1, 40.5)", async () => {
    const repo = new InMemoryRepo();
    await seed(repo);
    const svc = new VolumeReportService(repo, () => OFFSET);
    expect((await svc.listPours()).map((p) => p.ticketId)).toEqual([3, 2, 1]);
    expect((await svc.listPours({ from: iso("2024-03-10T04:00:00Z"), to: iso("2024-03-10T04:00:00Z") })).map((p) => p.ticketId)).toEqual([2]);
    expect((await svc.listPours({ limit: 1, offset: 1 })).map((p) => p.ticketId)).toEqual([2]);
    expect((await svc.listPours({ ticketId: 1 })).map((p) => p.ticketId)).toEqual([1]);
    await repo.upsertReturnedConcrete({ ticketId: 1, plantCode: "CONCRETE_PLANT_1", volumeTenths: 5, reasonCode: 1, returnedAt: iso("2024-03-10T05:00:00Z") });
    await repo.upsertReturnedConcrete({ ticketId: 2, plantCode: UNASSIGNED_PLANT, volumeTenths: 3, reasonCode: 1, returnedAt: iso("2024-03-10T06:00:00Z") });
    expect((await svc.listReturnedConcrete()).map((r) => r.ticketId)).toEqual([2, 1]);
    expect((await svc.listReturnedConcrete({ plant: "CONCRETE_PLANT_1" })).map((r) => r.ticketId)).toEqual([1]);
    expect(await svc.listReturnedConcrete({ disposition: "WASTED" })).toEqual([]);
  });
});
