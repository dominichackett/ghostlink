import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { testConfig as systemConfig } from "../fixtures/test-config";
import { GET as fleetGet } from "../../src/app/api/fleet/route";
import { GET as reportsGet } from "../../src/app/api/reports/route";
import { GET as inventoryGet } from "../../src/app/api/inventory/route";
import { GET as alertsGet } from "../../src/app/api/alerts/route";
import { POST as ackPost } from "../../src/app/api/alerts/[id]/ack/route";
import { GET as positionsGet } from "../../src/app/api/positions/route";
import { GET as configGet } from "../../src/app/api/config/route";
import { initServices, resetServices, type Services } from "../../src/server/container";
import { InMemoryRepo } from "../../src/server/db/memory-repo";

const T = new Date("2025-03-01T12:00:00.000Z");
const at = (min: number) => new Date(T.getTime() + min * 60_000);
const get = (path: string) => new Request(`http://x${path}`);
const ack = (id: string, body?: unknown) =>
  ackPost(new Request(`http://x/api/alerts/${id}/ack`, { method: "POST", body: body === undefined ? undefined : JSON.stringify(body) }),
    { params: Promise.resolve({ id }) });

let services: Services;
let repo: InMemoryRepo;

beforeEach(async () => {
  services = await initServices({ configOptions: { loader: async () => systemConfig } });
  repo = new InMemoryRepo();
  services.registerIngest({ repo, probe: async () => {}, log: () => {} });
});
afterEach(() => resetServices());

const position = (frameId: string, frameTs: Date) => ({
  frameId, callSign: "DUMP-01", lat: 10.5, lon: -61.4, speedKmh: 0, headingDeg: 0, lastStatus: 0xc1,
  sourceCode: 1, destCode: 2, frameTs, channel: "RADIO" as const, receivedAt: frameTs,
});

describe("query routes (Req 21.1-21.9, 28.10-28.12)", () => {
  it("GET /api/fleet flags a truck silent past the No-Contact Timeout (Req 28.11)", async () => {
    const timeout = services.config.get().beacon.noContactTimeoutSec;
    await repo.upsertTruck({ callSign: "DUMP-01", vehicleClass: "DUMP", lastSeenAt: new Date(Date.now() - (timeout + 60) * 1000) });
    await repo.upsertTruck({ callSign: "DUMP-02", vehicleClass: "DUMP", lastSeenAt: new Date() });
    const body = await (await fleetGet(get("/api/fleet"), undefined)).json();
    expect(body.fleet.map((t: { callSign: string; noContact: boolean }) => [t.callSign, t.noContact])).toEqual([
      ["DUMP-01", true], ["DUMP-02", false],
    ]);
    expect(body.fleet[0].lastSeenAt).toMatch(/Z$/);
  });

  it("GET /api/reports requires from and to, rejects bad ranges, and filters inclusively (Req 21.4, 21.7)", async () => {
    for (const q of ["", "?from=2025-03-01T00:00:00Z", "?from=nope&to=2025-03-02T00:00:00Z"]) {
      expect((await reportsGet(get(`/api/reports${q}`), undefined)).status).toBe(400);
    }
    const inverted = await reportsGet(get("/api/reports?from=2025-03-02T00:00:00Z&to=2025-03-01T00:00:00Z"), undefined);
    expect(inverted.status).toBe(400);
    expect(await inverted.json()).toMatchObject({ field: "from" });

    const mk = (frame: string, ts: Date) => ({
      dumpFrameId: frame, callSign: "DUMP-01", sourceCode: 1, destCode: 2, aggregate: "QUARTZITE" as const,
      tonnageTenths: 180, tonnageSource: "ENTERED" as const, scaleTicket: "S1", lat: 1, lon: 2, ts,
    });
    await repo.insertTonnageLog(mk("in-edge", at(60)));
    await repo.insertTonnageLog(mk("out", at(61)));
    await repo.insertDemurrage({ frameId: "d1", callSign: "DUMP-01", loadingSite: "TAPANA_QTZ", freeMinutes: 30, waitSeconds: 4000, excessMinutes: 37, chargeCents: 1000, createdAt: at(10) });
    await repo.upsertPour({ ticketId: 5, at: at(20), callSign: "RM-01", orderedTenths: 60, pourCompleteAt: at(20) });
    await repo.upsertReturnedConcrete({ ticketId: 5, plantCode: "UNASSIGNED", volumeTenths: 5, reasonCode: 1, returnedAt: at(30) });

    const q = `from=${T.toISOString()}&to=${at(60).toISOString()}`;
    const r = await reportsGet(get(`/api/reports?${q}`), undefined);
    expect(r.status).toBe(200);
    const body = await r.json();
    expect(body.tonnage.map((e: { dumpFrameId: string }) => e.dumpFrameId)).toEqual(["in-edge"]);
    expect(body.tonnage[0]).toMatchObject({ tonnageTenths: 180, tonnageSource: "ENTERED", scaleTicket: "S1", corrected: false });
    expect(body.demurrage).toHaveLength(1);
    expect(body.pours.map((p: { ticketId: number }) => p.ticketId)).toEqual([5]);
    expect(body.returnedConcrete).toHaveLength(1);
  });

  it("GET /api/inventory lists configured plants at 0 and stored levels in tenths (Req 21.5)", async () => {
    await repo.addInventory("CONCRETE_PLANT_1", "QUARTZITE", 237, T);
    const { inventory } = await (await inventoryGet(get("/api/inventory"), undefined)).json();
    expect(inventory.find((r: { plantCode: string; aggregate: string }) => r.plantCode === "CONCRETE_PLANT_1" && r.aggregate === "QUARTZITE"))
      .toMatchObject({ levelTenths: 237 });
    expect(inventory.find((r: { plantCode: string; aggregate: string }) => r.plantCode === "CONCRETE_PLANT_2" && r.aggregate === "LIMESTONE"))
      .toMatchObject({ levelTenths: 0 });
  });

  it("GET /api/alerts lists alerts with state, and POST ack moves ACTIVE to ACKNOWLEDGED once (Req 21.6, 8.5)", async () => {
    const id = await repo.insertAlert({ type: "TONNAGE_REVIEW", callSign: "DUMP-01", frameId: "f1", createdAt: T });
    await repo.insertAlert({ type: "LOW_STOCK", plantCode: "CONCRETE_PLANT_1", aggregate: "QUARTZITE", createdAt: at(1) });
    const list = await (await alertsGet(get("/api/alerts"), undefined)).json();
    expect(list.alerts.map((a: { type: string; status: string }) => [a.type, a.status])).toEqual([["LOW_STOCK", "ACTIVE"], ["TONNAGE_REVIEW", "ACTIVE"]]);
    expect((await alertsGet(get("/api/alerts?status=BOGUS"), undefined)).status).toBe(400);

    const events: unknown[] = [];
    services.subscribeEvents((e) => events.push(e));
    const first = await ack(String(id), { dispatcher: "Ann" });
    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({ changed: true, alert: { status: "ACKNOWLEDGED", acknowledgedBy: "Ann" } });
    expect(events).toHaveLength(1);
    const again = await ack(String(id));
    expect(await again.json()).toMatchObject({ changed: false, alert: { status: "ACKNOWLEDGED", acknowledgedBy: "Ann" } });
    expect(events).toHaveLength(1);

    expect((await ack("9999")).status).toBe(404);
    expect((await ack("abc")).status).toBe(400);
    const badName = await ack(String(id), { dispatcher: "" });
    expect(await badName.json()).toMatchObject({ field: "dispatcher" });
  });

  it("GET /api/positions needs a call sign, validates the range and pages newest first (Req 28.10, 28.12)", async () => {
    for (const m of [0, 1, 2]) await repo.insertPosition(position(`P${m}`, at(m)));
    expect((await positionsGet(get("/api/positions"), undefined)).status).toBe(400);
    expect((await positionsGet(get("/api/positions?callSign=DUMP-01&from=bad"), undefined)).status).toBe(400);
    expect((await positionsGet(get("/api/positions?callSign=DUMP-01&limit=0"), undefined)).status).toBe(400);
    const r = await positionsGet(get(`/api/positions?callSign=DUMP-01&from=${at(1).toISOString()}&limit=1&offset=0`), undefined);
    const body = await r.json();
    expect(body.positions.map((p: { frameId: string }) => p.frameId)).toEqual(["P2"]);
    expect(body).toMatchObject({ limit: 1, offset: 0 });
  });

  it("GET /api/positions includes both range bounds, rejects an inverted range and pages with offset (Req 28.12)", async () => {
    for (const m of [0, 1, 2, 3]) await repo.insertPosition(position(`P${m}`, at(m)));
    const q = (s: string) => positionsGet(get(`/api/positions?callSign=DUMP-01&${s}`), undefined);
    const both = await (await q(`from=${at(1).toISOString()}&to=${at(2).toISOString()}`)).json();
    expect(both.positions.map((p: { frameId: string }) => p.frameId)).toEqual(["P2", "P1"]);
    const inverted = await q(`from=${at(2).toISOString()}&to=${at(1).toISOString()}`);
    expect(inverted.status).toBe(400);
    expect(await inverted.json()).toMatchObject({ field: "from" });
    const page = await (await q("limit=2&offset=2")).json();
    expect(page.positions.map((p: { frameId: string }) => p.frameId)).toEqual(["P1", "P0"]);
    expect(page).toMatchObject({ limit: 2, offset: 2 });
  });

  it("POST /api/alerts/{id}/ack rejects a malformed body with 400 and answers 503 when the database is down (Req 21.8)", async () => {
    const id = await repo.insertAlert({ type: "TONNAGE_REVIEW", callSign: "DUMP-01", frameId: "f2", createdAt: T });
    const bad = await ack(String(id), "not an object");
    expect(bad.status).toBe(400);
    expect(await bad.json()).toMatchObject({ field: "body" });
    (repo as unknown as Record<string, unknown>).transaction = () => {
      throw Object.assign(new Error("refused"), { code: "ECONNREFUSED" });
    };
    expect((await ack(String(id))).status).toBe(503);
  });

  it("answers 503 when no repository is registered (Req 21.8)", async () => {
    resetServices();
    services = await initServices({ configOptions: { loader: async () => systemConfig } });
    const range = `from=${T.toISOString()}&to=${at(5).toISOString()}`;
    for (const res of await Promise.all([
      fleetGet(get("/api/fleet"), undefined), inventoryGet(get("/api/inventory"), undefined),
      alertsGet(get("/api/alerts"), undefined), positionsGet(get("/api/positions?callSign=DUMP-01"), undefined),
      reportsGet(get(`/api/reports?${range}`), undefined), ack("1"),
    ])) expect(res.status).toBe(503);
  });

  it("returns 503 on every MySQL-backed route when the database is down (Req 21.8)", async () => {
    const down = () => { throw Object.assign(new Error("refused"), { code: "ECONNREFUSED" }); };
    for (const m of ["listTrucks", "listInventory", "findAlerts", "listPositions", "listTonnageLog"] as const) {
      (repo as unknown as Record<string, unknown>)[m] = down;
    }
    const range = `from=${T.toISOString()}&to=${at(5).toISOString()}`;
    for (const res of await Promise.all([
      fleetGet(get("/api/fleet"), undefined), inventoryGet(get("/api/inventory"), undefined),
      alertsGet(get("/api/alerts"), undefined), positionsGet(get("/api/positions?callSign=DUMP-01"), undefined),
      reportsGet(get(`/api/reports?${range}`), undefined),
    ])) expect(res.status).toBe(503);
  });

  it("GET /api/config serves the public subset without Site Free Time, rates or database settings (Req 13.13, 15.14)", async () => {
    const res = await configGet(get("/api/config"), undefined);
    expect(res.status).toBe(200);
    const body = await res.json();
    const first = Object.keys(systemConfig.callSigns)[0];
    expect(body.callSigns[first]).toMatchObject({ kind: expect.stringMatching(/^(DUMP|READY_MIX)$/), nominalTons: expect.any(Number) });
    expect(body.pour).toEqual({
      volumeToleranceM3: systemConfig.pour.volumeToleranceM3,
      returnReasons: systemConfig.pour.returnReasons.map((r) => ({ ...r, retired: false })),
    });
    expect(body.ui.statusLabels).toBeDefined();
    expect(body.ui.sunriseLocal).toBe(systemConfig.ui.sunriseLocal);
    // Driver-side beacon and transport settings (Req 13.15-13.17, 13.24, 24.x).
    expect(body.beacon).toMatchObject({
      maxGpsFixAgeSec: systemConfig.beacon.maxGpsFixAgeSec,
      movingIntervalSec: systemConfig.beacon.movingIntervalSec,
      stationaryIntervalSec: systemConfig.beacon.stationaryIntervalSec,
      stationarySpeedKmh: systemConfig.beacon.stationarySpeedKmh,
      vhfFloorSec: systemConfig.beacon.vhfFloorSec,
      maxJitterSec: systemConfig.beacon.maxJitterSec,
      cadQuietPeriodMs: systemConfig.beacon.cadQuietPeriodMs,
    });
    expect(body.transport.reachabilityTimeoutMs).toBe(systemConfig.transport.reachabilityTimeoutMs);
    const text = JSON.stringify(body);
    expect(text).not.toContain("siteFreeMinutes");
    expect(text).not.toContain("siteRatePerMinuteTTD");
    // Loading site demurrage rates are now a documented public block (admin-maps design, Public config).
    expect(body.loadingSites).toEqual(systemConfig.loadingSites);
    expect(body.version).toBe(0);
    expect(body.source).toBe("SEED_FILE");
    expect(body.db).toBeUndefined();
  });
});

