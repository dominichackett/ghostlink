import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { testConfig as systemConfig } from "../fixtures/test-config";
import { POST as correctionPost } from "../../src/app/api/tonnage/[id]/corrections/route";
import { GET as auditGet } from "../../src/app/api/tonnage/[id]/audit/route";
import type { AgentEvent } from "../../src/server/agent/crew-agent";
import { initServices, resetServices, type Services } from "../../src/server/container";
import { InMemoryRepo } from "../../src/server/db/memory-repo";

const T = new Date("2025-03-01T12:00:00.000Z");
const ID1 = "11111111-1111-4111-8111-111111111111";
const ID2 = "22222222-2222-4222-8222-222222222222";
const ID_VOL = "33333333-3333-4333-8333-333333333333";

let services: Services;
let repo: InMemoryRepo;
let events: AgentEvent[];
let logId: number;

const post = (id: string, body: unknown) =>
  correctionPost(new Request(`http://x/api/tonnage/${id}/corrections`, { method: "POST", body: JSON.stringify(body) }),
    { params: Promise.resolve({ id }) });
const audit = (id: string) =>
  auditGet(new Request(`http://x/api/tonnage/${id}/audit`), { params: Promise.resolve({ id }) });
const ok = (o: Record<string, unknown> = {}) => ({ correctionId: ID1, newTonnage: 23.5, dispatcher: "Dispatcher A", ...o });

beforeEach(async () => {
  services = await initServices({ configOptions: { loader: async () => systemConfig } });
  repo = new InMemoryRepo();
  services.registerIngest({ repo, probe: async () => {}, log: () => {} });
  events = [];
  services.subscribeEvents((e) => events.push(e));
  logId = await repo.insertTonnageLog({
    dumpFrameId: "d1", callSign: "DUMP-01", sourceCode: 0x0001, destCode: 0x0020, aggregate: "QUARTZITE",
    tonnageTenths: 200, tonnageSource: "ESTIMATED", scaleTicket: null, lat: 10.6, lon: -61.5, ts: T,
  });
  await repo.addInventory("CONCRETE_PLANT_1", "QUARTZITE", 200, T);
});
afterEach(() => resetServices());

describe("POST /api/tonnage/{id}/corrections (Req 30.14, 30.16)", () => {
  it("applied: 200 with the updated entry, and events are published (Req 30.13)", async () => {
    const r = await post(String(logId), ok());
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ id: logId, tonnageTenths: 235, tonnageSource: "ENTERED", corrected: true });
    expect(events.map((e) => e.type)).toEqual(expect.arrayContaining(["tonnage", "inventory"]));
  });

  it("unchanged: 200 with the entry and no events, then a replay of it also publishes nothing (Req 30.7, 30.8)", async () => {
    const first = await post(String(logId), ok({ newTonnage: 20 }));
    expect(first.status).toBe(200);
    const firstBody = await first.json();
    expect(firstBody).toMatchObject({ tonnageTenths: 200, corrected: false });
    const again = await post(String(logId), ok({ newTonnage: 30 }));
    expect(again.status).toBe(200);
    expect(await again.json()).toEqual(firstBody);
    expect(events).toEqual([]);
    expect(await (await audit(String(logId))).json()).toEqual({ audit: [] });
  });

  it("replayed: returns the first result, changes nothing, publishes nothing new (Req 30.7)", async () => {
    const first = await (await post(String(logId), ok())).json();
    const n = events.length;
    const again = await post(String(logId), ok({ newTonnage: 25 }));
    expect(again.status).toBe(200);
    expect(await again.json()).toEqual(first);
    expect(events).toHaveLength(n);
    expect(await repo.getInventory("CONCRETE_PLANT_1", "QUARTZITE")).toBe(235);
  });

  it("409 for an ID first used on another entry, applied or unchanged, with no state change (Req 30.19)", async () => {
    for (const [i, tonnage] of [23.5, 20].entries()) {
      const id = i === 0 ? ID1 : ID2;
      const other = await repo.insertTonnageLog({
        dumpFrameId: `x${i}`, callSign: "DUMP-01", sourceCode: 0x0001, destCode: 0x0020, aggregate: "QUARTZITE",
        tonnageTenths: 150, tonnageSource: "ESTIMATED", scaleTicket: null, lat: 10.6, lon: -61.5, ts: T,
      });
      expect((await post(String(logId), ok({ correctionId: id, newTonnage: tonnage }))).status).toBe(200);
      const inv = await repo.getInventory("CONCRETE_PLANT_1", "QUARTZITE");
      const n = events.length;
      const r = await post(String(other), ok({ correctionId: id, newTonnage: 18 }));
      expect(r.status).toBe(409);
      expect(events).toHaveLength(n);
      expect(await repo.getTonnageLog(other)).toMatchObject({ tonnageTenths: 150, corrected: false });
      expect(await (await audit(String(other))).json()).toEqual({ audit: [] });
      expect(await repo.getInventory("CONCRETE_PLANT_1", "QUARTZITE")).toBe(inv);
    }
  });
  it("accepts newTenths as an integer alternative", async () => {
    const r = await post(String(logId), { correctionId: ID1, newTenths: 210, dispatcher: "D" });
    expect(await r.json()).toMatchObject({ tonnageTenths: 210 });
  });

  it("400 names each bad field (Req 30.9, 34.9)", async () => {
    const cases: [Record<string, unknown>, string][] = [
      [ok({ correctionId: "" }), "correctionId"],
      [ok({ correctionId: 5 }), "correctionId"],
      [ok({ dispatcher: "" }), "dispatcher"],
      [ok({ dispatcher: "x".repeat(65) }), "dispatcher"],
      [ok({ newTonnage: 23.55 }), "newTonnage"],
      [ok({ newTonnage: "20" }), "newTonnage"],
      [ok({ newTonnage: 9999 }), "newTonnage"],
      [{ correctionId: ID1, dispatcher: "D" }, "newTonnage"],
    ];
    for (const [body, field] of cases) {
      const r = await post(String(logId), body);
      expect(r.status, field).toBe(400);
      expect(await r.json()).toMatchObject({ field });
    }
    expect((await post("abc", ok())).status).toBe(400);
    const raw = await correctionPost(new Request("http://x", { method: "POST", body: "nope" }), { params: Promise.resolve({ id: String(logId) }) });
    expect(await raw.json()).toMatchObject({ field: "body" });
    expect(await repo.getTonnageLog(logId)).toMatchObject({ tonnageTenths: 200 });
  });

  it("400 on correctionId when a volume correction used it", async () => {
    await repo.insertCorrectionId({ correctionId: ID_VOL, kind: "VOLUME", targetId: 7, resultSnapshot: {}, recordedAt: T });
    const r = await post(String(logId), ok({ correctionId: ID_VOL }));
    expect(r.status).toBe(400);
    expect(await r.json()).toMatchObject({ field: "correctionId" });
  });

  it("404 for a missing entry (Req 30.16)", async () => {
    expect((await post("9999", ok())).status).toBe(404);
  });

  it("503 with no repo (Req 30.16)", async () => {
    resetServices();
    services = await initServices({ configOptions: { loader: async () => systemConfig } });
    expect((await post(String(logId), ok())).status).toBe(503);
    expect((await audit(String(logId))).status).toBe(503);
  });
});

describe("GET /api/tonnage/{id}/audit (Req 30.15, 30.16)", () => {
  it("lists audit entries in ascending time order", async () => {
    await post(String(logId), ok());
    await post(String(logId), ok({ correctionId: ID2, newTonnage: 25 }));
    const r = await audit(String(logId));
    expect(r.status).toBe(200);
    const { audit: rows } = await r.json();
    expect(rows.map((a: { newTenths: number }) => a.newTenths)).toEqual([235, 250]);
    expect(rows[0]).toMatchObject({ correctionId: ID1, dispatcher: "Dispatcher A", oldTenths: 200 });
    const times = rows.map((a: { correctedAt: string }) => Date.parse(a.correctedAt));
    expect(times).toEqual([...times].sort((a, b) => a - b));
  });

  it("404 for a missing entry", async () => {
    expect((await audit("9999")).status).toBe(404);
  });
});
