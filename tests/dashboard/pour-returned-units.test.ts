// Task 20.11 gap test (Req 37.4): a Disposition submit through the session updates the row of the RETURNED tab.
//
// The other items of task 20.11 are covered by existing tests:
//  - New status colours, ARRIVED_ON_SITE orange, POUR_STARTED purple, POUR_COMPLETE teal, RETURNED_TO_PLANT brown (Req 6.3):
//    dashboard-units.test.ts "load status colours (Req 6.3)" (token mapping and hue per theme).
//  - Volume Review Alert fields (Ticket ID, volumes, tolerance, condition): alerts-inventory-logs.test.ts "shows a Volume
//    Review Alert with Ticket ID, volumes, tolerance and the raising condition"; markup in alerts-inventory-logs-render.test.ts.
//  - Volume Review link (Req 36.7): volume-correction.test.ts "Volume Review alert link (Req 36.7)" and
//    alerts-inventory-logs.test.ts "OPEN action (Req 30.18, 36.7)".
//  - Correction dialog reuses its Correction ID and rejects invalid volumes (Req 38.4): volume-correction.test.ts "reuses the
//    Correction ID on retry after a network failure", "sends nothing for an invalid form", "validateVolumeForm mirrors ...".
//  - Ticket detail audit entries ascending (Req 38.8): ticket-detail.test.ts "orders the Volume Audit Entries ascending by
//    time" and "lists the Volume Audit Entries in ascending time order in the markup".
//  - PENDING record highlighted (Req 37.4): returned-concrete.test.ts "lists the PENDING records first with the badge text,
//    the icon and the attention tone".
//  - Summaries group a missing Batching Plant as UNASSIGNED (Req 39.2): volume-summary.test.ts "groups tickets with no
//    Batching Plant as UNASSIGNED ...".
//  - Site Demurrage rows show the Ticket ID (Req 39.6): alerts-inventory-logs.test.ts "keeps all fields of loading and Site
//    Demurrage rows" and alerts-inventory-logs-render.test.ts "shows all demurrage fields ...".
import { describe, expect, it } from "vitest";
import { createReturnedApi, type FetchLike } from "../../src/dashboard/panels/api";
import { DispositionSession } from "../../src/dashboard/panels/returned-disposition";
import { buildReturnedRows } from "../../src/dashboard/panels/returned-model";

const T0 = Date.parse("2025-03-12T18:32:07.000Z");
const iso = (ms: number) => new Date(ms).toISOString();

const pending = {
  id: 11, ticketId: 10482, plantCode: "CONCRETE_PLANT_2", volumeTenths: 10, reasonCode: 1,
  returnedAt: iso(T0 - 40 * 60_000), disposition: "PENDING", dispositionBy: null, dispositionAt: null,
};

describe("Disposition submit updates the row (Req 37.4, 37.5)", () => {
  it("shows the record the server answered with, and the row leaves the PENDING group", async () => {
    const answered = { ...pending, disposition: "REUSED", dispositionBy: "Sam", dispositionAt: iso(T0) };
    const fetchFn: FetchLike = async () => ({ ok: true, status: 200, json: async () => answered });
    const out = await new DispositionSession({ id: 11, ticketId: 10482 }, createReturnedApi(fetchFn))
      .submit({ disposition: "REUSED", dispatcher: "Sam" });
    expect(out.kind).toBe("applied");
    if (out.kind !== "applied") return;

    const other = { ...pending, id: 12, ticketId: 10475, returnedAt: iso(T0 - 90 * 60_000) };
    const before = buildReturnedRows([pending, other]);
    expect(before.map((r) => [r.ticketId, r.disposition])).toEqual([[10482, "PENDING"], [10475, "PENDING"]]);

    // The broadcast has not arrived, so the stored record still says PENDING and the answer is the override.
    const after = buildReturnedRows([pending, other], new Map(), new Map([[11, out.record]]));
    expect(after.map((r) => [r.ticketId, r.disposition])).toEqual([[10475, "PENDING"], [10482, "REUSED"]]);
    expect(after.find((r) => r.ticketId === 10482)).toMatchObject({ dispositionBy: "Sam", dispositionAtMs: T0 });
  });
});
