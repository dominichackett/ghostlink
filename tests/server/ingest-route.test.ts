import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { systemConfig } from "../../config/system-config";
import { GET as healthGet } from "../../src/app/api/health/route";
import { GET as framesGet, POST as framesPost } from "../../src/app/api/frames/route";
import { POST as radioPost } from "../../src/app/api/frames/radio/route";
import { encodeFrame } from "../../src/protocol/frame";
import { DestinationCode, SourceCode, StatusCode } from "../../src/protocol/types";
import { initServices, resetServices, type Services } from "../../src/server/container";
import { InMemoryRepo } from "../../src/server/db/memory-repo";

const T0 = 1_700_000_000;
const frame = (seq: number, callSign = "DUMP-01") =>
  encodeFrame({
    callSign, source: SourceCode.TAPANA_QTZ, destination: DestinationCode.CONCRETE_PLANT_1,
    status: StatusCode.EN_ROUTE, lat: 10.6, lon: -61.5, timestamp: T0, seq,
  });

const post = (bytes: Uint8Array) =>
  new Request("http://x/api/frames", { method: "POST", headers: { "content-type": "application/octet-stream" }, body: bytes as BodyInit });

let services: Services;
let repo: InMemoryRepo;

beforeEach(async () => {
  services = await initServices({ configOptions: { loader: async () => systemConfig } });
  repo = new InMemoryRepo();
  services.registerIngest({ repo, probe: async () => { throw new Error("down"); }, log: () => {},
    ingestOptions: { sleep: async () => {}, backoff: { initialDelayMs: 1, maxDelayMs: 1, maxAttempts: 1 } } });
});
afterEach(() => resetServices());

describe("ingest routes (Req 20.1, 20.4-20.9, 27.8, 27.9)", () => {
  it("POST /api/frames accepts then reports a duplicate, both 200 (Req 19.4)", async () => {
    const bytes = frame(1);
    const a = await framesPost(post(bytes), undefined);
    expect(a.status).toBe(200);
    expect(await a.json()).toEqual({ status: "accepted", frameId: `DUMP-01:00001:${T0}` });
    const b = await framesPost(post(bytes), undefined);
    expect(await b.json()).toMatchObject({ status: "duplicate" });
    expect((await repo.getFrameByFrameId(`DUMP-01:00001:${T0}`))?.channel).toBe("INTERNET");
  });

  it("returns 400 naming the field for a bad CRC and for an empty body", async () => {
    const bad = frame(2).slice();
    bad[bad.length - 1] ^= 0xff;
    const r = await framesPost(post(bad), undefined);
    expect(r.status).toBe(400);
    expect(await r.json()).toMatchObject({ field: "crc" });
    expect((await framesPost(post(new Uint8Array(0)), undefined)).status).toBe(400);
    expect((await framesPost(post(new Uint8Array(400)), undefined)).status).toBe(400);
  });

  it("POST /api/frames/radio records RADIO and buffers with 202 when the database is down (Req 14.17, 27.9)", async () => {
    const ok = await radioPost(post(frame(3)), undefined);
    expect(ok.status).toBe(200);
    expect((await repo.getFrameByFrameId(`DUMP-01:00003:${T0}`))?.channel).toBe("RADIO");

    repo.setFailureHook((op) => {
      if (op === "insertFrame") throw Object.assign(new Error("refused"), { code: "ECONNREFUSED" });
    });
    const buffered = await radioPost(post(frame(4)), undefined);
    expect(buffered.status).toBe(202);
    expect(await buffered.json()).toEqual({ buffered: true });
    expect(services.radioBuffer?.size).toBe(1);

    const internet = await framesPost(post(frame(5)), undefined);
    expect(internet.status).toBe(503);
  });

  it("GET /api/frames lists newest first with Frame ID and Channel, and validates paging (Req 21.2, 21.3)", async () => {
    await framesPost(post(frame(6)), undefined);
    await radioPost(post(frame(7)), undefined);
    const r = await framesGet(new Request("http://x/api/frames?limit=1"), undefined);
    const body = await r.json();
    expect(body.frames).toHaveLength(1);
    expect(body.frames[0]).toMatchObject({ frameId: `DUMP-01:00007:${T0}`, channel: "RADIO" });
    const bad = await framesGet(new Request("http://x/api/frames?limit=0"), undefined);
    expect(bad.status).toBe(400);
    expect(await bad.json()).toMatchObject({ field: "limit" });
  });
});

describe("ingest route edge cases (Req 20.5, 20.6, 21.3, 21.8)", () => {
  it("GET /api/frames pages with offset and rejects a bad offset with 400", async () => {
    for (const s of [8, 9, 10]) await framesPost(post(frame(s)), undefined);
    const page = await (await framesGet(new Request("http://x/api/frames?limit=1&offset=1"), undefined)).json();
    expect(page.frames.map((f: { frameId: string }) => f.frameId)).toEqual([`DUMP-01:00009:${T0}`]);
    expect(page).toMatchObject({ limit: 1, offset: 1 });
    const bad = await framesGet(new Request("http://x/api/frames?offset=-1"), undefined);
    expect(bad.status).toBe(400);
    expect(await bad.json()).toMatchObject({ field: "offset" });
  });

  it("answers 503 for the list and both POST routes when the services are not registered", async () => {
    resetServices();
    services = await initServices({ configOptions: { loader: async () => systemConfig } });
    expect((await framesGet(new Request("http://x/api/frames"), undefined)).status).toBe(503);
    expect((await framesPost(post(frame(11)), undefined)).status).toBe(503);
    expect((await radioPost(post(frame(12)), undefined)).status).toBe(503);
  });

  it("GET /api/frames answers 503 when the database is down", async () => {
    (repo as unknown as Record<string, unknown>).listFrames = () => {
      throw Object.assign(new Error("refused"), { code: "ECONNREFUSED" });
    };
    expect((await framesGet(new Request("http://x/api/frames"), undefined)).status).toBe(503);
  });
});

describe("GET /api/health (Req 14.19, 14.20, 20.2, 20.3)", () => {
  const config = { source: "SEED_FILE", version: 0 };
  it("reports db unavailable with no pool, and ok when the pool answers", async () => {
    expect(await (await healthGet()).json()).toEqual({ server: "ok", db: "unavailable", config });
    services.registerPool({ query: async () => [[]] } as never);
    expect(await (await healthGet()).json()).toEqual({ server: "ok", db: "ok", config });
    services.registerPool({ query: async () => { throw new Error("down"); } } as never);
    expect(await (await healthGet()).json()).toEqual({ server: "ok", db: "unavailable", config });
  });
});
