import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { testConfig as systemConfig } from "../fixtures/test-config";
import { GET as pourList } from "../../src/app/api/pours/route";
import { GET as pourGet } from "../../src/app/api/pours/[ticketId]/route";
import { GET as auditGet } from "../../src/app/api/pours/[ticketId]/audit/route";
import { POST as correctionPost } from "../../src/app/api/pours/[ticketId]/corrections/route";
import { GET as returnedList } from "../../src/app/api/returned-concrete/route";
import { PATCH as dispositionPatch } from "../../src/app/api/returned-concrete/[id]/disposition/route";
import { GET as volumesGet } from "../../src/app/api/reports/volumes/route";
import type { AgentEvent } from "../../src/server/agent/crew-agent";
import { initServices, resetServices, type Services } from "../../src/server/container";
import type { NewTicket } from "../../src/server/db/agent-repo";
import { InMemoryRepo } from "../../src/server/db/memory-repo";

const T = new Date("2025-03-01T12:00:00.000Z");
const at = (min: number) => new Date(T.getTime() + min * 60_000);
const ID1 = "11111111-1111-4111-8111-111111111111";
const ID2 = "22222222-2222-4222-8222-222222222222";

let services: Services;
let repo: InMemoryRepo;
let events: AgentEvent[];

const ticket = (o: Partial<NewTicket> = {}): NewTicket => ({
  ticketId: 5, revision: 1, action: "ISSUE", callSign: "MIX-01", customer: "Kal", jobSite: "ARIMA", siteLat: 10.6, siteLon: -61.3,
  mixDesign: "C25", volumeTenths: 60, batchTime: T, notes: "", ticketStatus: "SENT", deliveryState: "DELIVERED",
  createdAt: T, nextRetryAt: T, ...o,
});
const get = (h: (r: Request, c: never) => Response | Promise<Response>, url: string, params: object = {}) =>
  h(new Request(`http://x${url}`), { params: Promise.resolve(params) } as never);
const post = (ticketId: string, body: unknown) =>
  correctionPost(new Request("http://x/c", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) }),
    { params: Promise.resolve({ ticketId }) });
const patch = (id: string, body: unknown) =>
  dispositionPatch(new Request("http://x/d", { method: "PATCH", body: JSON.stringify(body) }), { params: Promise.resolve({ id }) });
const ok = (o: Record<string, unknown> = {}) =>
  ({ correctionId: ID1, newPoured: 5.5, newReturned: 0.5, reasonCode: 1, dispatcher: "Dee", ...o });

beforeEach(async () => {
  services = await initServices({ configOptions: { loader: async () => systemConfig } });
  repo = new InMemoryRepo();
  services.registerIngest({ repo, probe: async () => {}, log: () => {} });
  events = [];
  services.subscribeEvents((e) => events.push(e));
  await repo.insertTicket(ticket());
  await repo.insertTicket(ticket({ ticketId: 6 }));
});
afterEach(() => resetServices());

describe("GET /api/pours/{ticketId} and audit (Req 40.2, 40.3, 40.9)", () => {
  it("returns the Pour Record, 404 for an unknown ticket, 400 for a bad id", async () => {
    await repo.upsertPour({ ticketId: 5, at: T, ticketRevision: 1, callSign: "MIX-01", orderedTenths: 60, pouredTenths: 55 });
    const r = await get(pourGet, "/p", { ticketId: "5" });
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ ticketId: 5, orderedTenths: 60, pouredTenths: 55, corrected: false });
    expect((await get(pourGet, "/p", { ticketId: "99" })).status).toBe(404);
    expect(await (await get(pourGet, "/p", { ticketId: "x" })).json()).toMatchObject({ field: "ticketId" });
  });

  it("lists audit entries in ascending time order and 404 for an unknown ticket", async () => {
    const entry = (correctionId: string, min: number) => ({
      correctionId, ticketId: 5, actorKind: "DISPATCHER" as const, actor: "d", at: at(min),
      newPouredTenths: 1, newReturnedTenths: 0, newReasonCode: 0,
    });
    await repo.insertVolumeAudit(entry(ID2, 9));
    await repo.insertVolumeAudit(entry(ID1, 2));
    const r = await get(auditGet, "/a", { ticketId: "5" });
    expect(r.status).toBe(200);
    expect(((await r.json()) as { audit: { correctionId: string }[] }).audit.map((a) => a.correctionId)).toEqual([ID1, ID2]);
    expect((await get(auditGet, "/a", { ticketId: "99" })).status).toBe(404);
  });
});

describe("POST /api/pours/{ticketId}/corrections (Req 40.4, 38.2-38.7)", () => {
  it("applied: 200 with the updated record and events published after the change (Req 38.9)", async () => {
    const r = await post("5", ok());
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ ticketId: 5, pouredTenths: 55, returnedTenths: 5, reasonCode: 1, corrected: true });
    // A created Pour Record has no return time, so no Returned Concrete Record or event follows (Req 37.1, 38.7).
    expect(events.map((e) => e.type)).toEqual(["pour"]);
  });

  it("unchanged and replayed: 200, no events, no new audit entry (Req 38.4, 38.5)", async () => {
    const first = await (await post("5", ok())).json();
    const n = events.length;
    const replay = await post("5", ok({ newPoured: 1 }));
    expect(replay.status).toBe(200);
    expect(await replay.json()).toEqual(first);
    const same = await post("5", ok({ correctionId: ID2 }));
    expect(same.status).toBe(200);
    expect(events).toHaveLength(n);
    expect(await repo.listVolumeAudit(5)).toHaveLength(1);
  });

  it("creates the Pour Record when the ticket has none (Req 38.7)", async () => {
    expect(await repo.getPour(5)).toBeUndefined();
    expect((await post("5", ok())).status).toBe(200);
    expect(await repo.getPour(5)).toMatchObject({ pourCompleteAt: null, corrected: true });
  });

  it("404 for an unknown ticket", async () => {
    expect((await post("99", ok())).status).toBe(404);
  });

  it("409 for an ID used on another ticket or by a tonnage correction, with no change and no events", async () => {
    await post("5", ok());
    await repo.insertCorrectionId({ correctionId: ID2, kind: "TONNAGE", targetId: 1, resultSnapshot: {}, recordedAt: T });
    const n = events.length;
    expect((await post("6", ok())).status).toBe(409);
    expect((await post("5", ok({ correctionId: ID2 }))).status).toBe(409);
    expect(events).toHaveLength(n);
    expect(await repo.getPour(6)).toBeUndefined();
  });

  it("400 naming each field", async () => {
    const cases: [Record<string, unknown>, string][] = [
      [{ correctionId: "" }, "correctionId"],
      [{ dispatcher: "" }, "dispatcher"],
      [{ newPoured: undefined }, "newPoured"],
      [{ newPoured: 5.55 }, "newPoured"],
      [{ newReturned: -1 }, "newReturned"],
      [{ newReturned: "2" }, "newReturned"],
      [{ reasonCode: 300 }, "reasonCode"],
      [{ newPoured: 9, newReturned: 0, reasonCode: 0 }, "newPoured"], // above ticket volume plus tolerance
      [{ reasonCode: 0 }, "reasonCode"], // returned volume needs a reason
    ];
    for (const [o, field] of cases) {
      const r = await post("5", ok(o));
      expect(r.status, field).toBe(400);
      expect(await r.json()).toMatchObject({ field });
    }
    expect((await post("5", "{")).status).toBe(400);
    expect(await repo.getPour(5)).toBeUndefined();
    expect(events).toEqual([]);
  });
});

describe("GET /api/pours (Req 40.1, 40.8, 40.10)", () => {
  beforeEach(async () => {
    await repo.upsertPour({ ticketId: 5, at: T, callSign: "MIX-01", orderedTenths: 60, pourCompleteAt: at(10) });
    await repo.upsertPour({ ticketId: 6, at: T, callSign: "MIX-02", orderedTenths: 60, pourCompleteAt: at(20) });
  });
  const ids = async (qs: string) => ((await (await get(pourList, `/p?${qs}`)).json()) as { pours: { ticketId: number }[] }).pours.map((p) => p.ticketId);

  it("sorts newest first, filters, pages and treats the range as inclusive", async () => {
    expect(await ids("")).toEqual([6, 5]);
    expect(await ids("callSign=MIX-01")).toEqual([5]);
    expect(await ids("ticketId=6")).toEqual([6]);
    expect(await ids(`from=${at(10).toISOString()}&to=${at(10).toISOString()}`)).toEqual([5]);
    expect(await ids("limit=1&offset=1")).toEqual([5]);
  });

  it("400 for malformed paging, a bad time and an inverted range", async () => {
    for (const [qs, field] of [["limit=0", "limit"], ["offset=-1", "offset"], ["from=yesterday", "from"], ["ticketId=0", "ticketId"],
      [`from=${at(5).toISOString()}&to=${at(1).toISOString()}`, "from"]] as const) {
      const r = await get(pourList, `/p?${qs}`);
      expect(r.status, qs).toBe(400);
      expect(await r.json()).toMatchObject({ field });
    }
  });
});

describe("returned concrete routes (Req 40.5, 40.6)", () => {
  let rid: number;
  beforeEach(async () => {
    rid = (await repo.upsertReturnedConcrete({ ticketId: 5, plantCode: "CONCRETE_PLANT_1", volumeTenths: 5, reasonCode: 1, returnedAt: at(10) })).id;
    await repo.upsertReturnedConcrete({ ticketId: 6, plantCode: "UNASSIGNED", volumeTenths: 8, reasonCode: 2, returnedAt: at(20) });
  });
  const ids = async (qs: string) =>
    ((await (await get(returnedList, `/r?${qs}`)).json()) as { returnedConcrete: { ticketId: number }[] }).returnedConcrete.map((r) => r.ticketId);

  it("filters by disposition, plant and range, sorts by return time descending and pages", async () => {
    expect(await ids("")).toEqual([6, 5]);
    expect(await ids("plant=CONCRETE_PLANT_1")).toEqual([5]);
    expect(await ids("disposition=WASTED")).toEqual([]);
    expect(await ids(`from=${at(10).toISOString()}&to=${at(10).toISOString()}`)).toEqual([5]);
    expect(await ids("limit=1&offset=1")).toEqual([5]);
  });

  it("400 for a bad disposition, plant or inverted range", async () => {
    for (const [qs, field] of [["disposition=NOPE", "disposition"], ["plant=bad plant", "plant"],
      [`from=${at(5).toISOString()}&to=${at(1).toISOString()}`, "from"]] as const) {
      const r = await get(returnedList, `/r?${qs}`);
      expect(r.status, qs).toBe(400);
      expect(await r.json()).toMatchObject({ field });
    }
  });

  it("sets the disposition, allows a repeat, publishes after commit, and rejects 400 and 404", async () => {
    const r = await patch(String(rid), { disposition: "REUSED", dispatcher: "Dee" });
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ id: rid, disposition: "REUSED", dispositionBy: "Dee" });
    expect(events.filter((e) => e.type === "returned")).toHaveLength(1);
    expect((await patch(String(rid), { disposition: "REUSED", dispatcher: "Sam" })).status).toBe(200);
    expect(await repo.lockReturnedConcrete(rid)).toMatchObject({ dispositionBy: "Sam" });

    const n = events.length;
    for (const [body, field] of [[{ disposition: "PENDING", dispatcher: "d" }, "disposition"], [{ disposition: "WASTED", dispatcher: "" }, "dispatcher"]] as const) {
      const bad = await patch(String(rid), body);
      expect(bad.status).toBe(400);
      expect(await bad.json()).toMatchObject({ field });
    }
    expect((await patch("999", { disposition: "WASTED", dispatcher: "d" })).status).toBe(404);
    expect(events).toHaveLength(n);
  });
});

describe("GET /api/reports/volumes (Req 40.7)", () => {
  it("sums volumes across the days of the range and 400s for a missing or inverted range", async () => {
    await repo.upsertPour({ ticketId: 5, at: T, callSign: "MIX-01", orderedTenths: 60, pouredTenths: 55, returnedTenths: 5, pourCompleteAt: T });
    const url = `/v?from=${at(-600).toISOString()}&to=${at(600).toISOString()}`;
    const r = await get(volumesGet, url);
    expect(r.status).toBe(200);
    const body = (await r.json()) as { days: { totals: { pouredTenths: number; pours: number } }[]; siteDemurrageCents: number };
    expect(body.days.reduce((s, d) => s + d.totals.pouredTenths, 0)).toBe(55);
    expect(body.days.reduce((s, d) => s + d.totals.pours, 0)).toBe(1);
    expect(body.siteDemurrageCents).toBe(0);
    expect(await (await get(volumesGet, "/v?from=2025-03-01T00:00:00Z")).json()).toMatchObject({ field: "to" });
    expect((await get(volumesGet, `/v?from=${at(5).toISOString()}&to=${at(1).toISOString()}`)).status).toBe(400);
  });
});

describe("path ids and inclusive bounds (Req 40.1, 40.4, 40.9, 40.10)", () => {
  it("400 for a malformed path id on audit, corrections and disposition", async () => {
    expect((await get(auditGet, "/a", { ticketId: "x" })).status).toBe(400);
    expect((await post("x", ok())).status).toBe(400);
    expect((await patch("x", { disposition: "WASTED", dispatcher: "d" })).status).toBe(400);
  });

  it("includes both ends of a range with distinct bounds", async () => {
    await repo.upsertPour({ ticketId: 5, at: T, callSign: "MIX-01", orderedTenths: 60, pourCompleteAt: at(10) });
    await repo.upsertPour({ ticketId: 6, at: T, callSign: "MIX-02", orderedTenths: 60, pourCompleteAt: at(20) });
    const r = await get(pourList, `/p?from=${at(10).toISOString()}&to=${at(20).toISOString()}`);
    expect(((await r.json()) as { pours: unknown[] }).pours).toHaveLength(2);
  });
});

describe("503 without a database", () => {
  it("every route answers 503 when no repo is registered", async () => {
    services.repo = undefined;
    services.volumeReport = undefined;
    const range = `from=${at(0).toISOString()}&to=${at(1).toISOString()}`;
    const statuses = [
      (await get(pourList, "/p")).status,
      (await get(pourGet, "/p", { ticketId: "5" })).status,
      (await get(auditGet, "/a", { ticketId: "5" })).status,
      (await post("5", ok())).status,
      (await get(returnedList, "/r")).status,
      (await patch("1", { disposition: "WASTED", dispatcher: "d" })).status,
      (await get(volumesGet, `/v?${range}`)).status,
    ];
    expect(statuses).toEqual(Array(7).fill(503));
  });
});
