import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { testConfig as systemConfig } from "../fixtures/test-config";
import { GET as ticketList, POST as ticketCreate } from "../../src/app/api/tickets/route";
import { GET as ticketGet, PUT as ticketPut } from "../../src/app/api/tickets/[ticketId]/route";
import { POST as ticketCancel } from "../../src/app/api/tickets/[ticketId]/cancel/route";
import { POST as ticketResend } from "../../src/app/api/tickets/[ticketId]/resend/route";
import { PATCH as ticketStatus } from "../../src/app/api/tickets/[ticketId]/status/route";
import { GET as ticketPending } from "../../src/app/api/tickets/pending/route";
import { GET as ticketStream } from "../../src/app/api/tickets/stream/route";
import { initServices, resetServices, type Services } from "../../src/server/container";
import type { NewTicket, TicketRow } from "../../src/server/db/agent-repo";
import { InMemoryRepo } from "../../src/server/db/memory-repo";
import { Scheduler } from "../../src/server/scheduler";

let services: Services;
let repo: InMemoryRepo;

const body = (o: Record<string, unknown> = {}) => ({
  callSign: "TM-01", customer: "Acme Builders", jobSite: "Chaguanas Site", siteLat: 10.5, siteLon: -61.4,
  mixDesign: "M25", volumeM3: 6, batchTime: "2025-01-01T08:30:00Z", notes: "Gate B", ...o,
});
const stored = (o: Partial<NewTicket> = {}): NewTicket => ({
  ticketId: 50, revision: 1, action: "ISSUE", callSign: "TM-01", customer: "Kal", jobSite: "ARIMA", siteLat: 10.6, siteLon: -61.3,
  mixDesign: "C25", volumeTenths: 60, batchTime: new Date("2025-02-01T08:00:00Z"), notes: "", ticketStatus: "SENT",
  deliveryState: "PENDING", createdAt: new Date("2025-02-01T07:00:00Z"), ...o,
});

type Ctx = { params: Promise<Record<string, string>> };
const ctx = (params: Record<string, string> = {}): Ctx => ({ params: Promise.resolve(params) });
const send = (h: (r: Request, c: never) => Response | Promise<Response>, method: string, url: string, b?: unknown, params = {}) =>
  h(new Request(`http://x${url}`, { method, ...(b === undefined ? {} : { body: typeof b === "string" ? b : JSON.stringify(b) }) }), ctx(params) as never);
const get = (h: (r: Request, c: never) => Response | Promise<Response>, url: string, params = {}) => send(h, "GET", url, undefined, params);
const json = async (r: Response) => (await r.json()) as Record<string, any>;

beforeEach(async () => {
  services = await initServices({ configOptions: { loader: async () => systemConfig } });
  repo = new InMemoryRepo();
  services.registerIngest({ repo, probe: async () => {}, log: () => {} });
  // A scheduler that never fires: retries stay armed but idle.
  services.registerScheduler(new Scheduler({ repo, config: services.config, setTimer: () => 0, clearTimer: () => {}, log: () => {} }));
  services.registerSync({ log: () => {} });
  services.registerTicketDelivery();
});
afterEach(() => resetServices());

/** Reads the SSE body until `text` appears. */
async function readUntil(reader: ReadableStreamDefaultReader<Uint8Array>, text: string, acc = { s: "" }): Promise<string> {
  const dec = new TextDecoder();
  const deadline = Date.now() + 2000;
  while (!acc.s.includes(text)) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${text}. Got: ${acc.s}`);
    const r = await Promise.race([reader.read(), new Promise<never>((_, rej) => setTimeout(() => rej(new Error(`Timed out waiting for ${text}. Got: ${acc.s}`)), 2000))]);
    if (r.done) break;
    acc.s += dec.decode(r.value);
  }
  return acc.s;
}
/** Ticket messages of an SSE body. The named `config` events are not tickets. */
const dataLines = (s: string) =>
  s.split("\n\n").filter((f) => !f.startsWith("event: config")).flatMap((f) => f.split("\n")).filter((l) => l.startsWith("data: ")).map((l) => JSON.parse(l.slice(6)) as TicketRow);
/** Config events of an SSE body, in order. */
const configEvents = (s: string) => [...s.matchAll(/event: config\ndata: (\{[^\n]*\})\n\n/g)].map((m) => JSON.parse(m[1]!) as { version: number });

describe("POST /api/tickets (Req 34.1)", () => {
  it("201 with revision 1 and an assigned Ticket ID", async () => {
    const r = await send(ticketCreate, "POST", "/t", body());
    expect(r.status).toBe(201);
    expect(await json(r)).toMatchObject({ ticketId: 1, revision: 1, ticketStatus: "CREATED", deliveryState: "PENDING", volumeTenths: 60, batchingPlant: null });
  });

  it("accepts the optional batching plant", async () => {
    const r = await send(ticketCreate, "POST", "/t", body({ batchingPlant: "CONCRETE_PLANT_2" }));
    expect((await json(r)).batchingPlant).toBe("CONCRETE_PLANT_2");
  });

  it.each([
    ["callSign", { callSign: "NOPE-9" }], ["customer", { customer: "" }], ["jobSite", { jobSite: "" }],
    ["siteLat", { siteLat: 91 }], ["siteLon", { siteLon: 181 }], ["mixDesign", { mixDesign: "" }],
    ["volumeM3", { volumeM3: 6.05 }], ["batchTime", { batchTime: "tomorrow" }], ["batchingPlant", { batchingPlant: "CONCRETE_PLANT_9" }],
    ["ticketId", { ticketId: 0 }],
  ])("400 names the field %s", async (field, patch) => {
    const r = await send(ticketCreate, "POST", "/t", body(patch));
    expect(r.status).toBe(400);
    expect(await json(r)).toMatchObject({ field });
  });

  it("400 names body for malformed JSON", async () => {
    const r = await send(ticketCreate, "POST", "/t", "{nope");
    expect(r.status).toBe(400);
    expect(await json(r)).toMatchObject({ field: "body" });
  });

  it("409 for a Ticket ID in use", async () => {
    await send(ticketCreate, "POST", "/t", body({ ticketId: 7 }));
    expect((await send(ticketCreate, "POST", "/t", body({ ticketId: 7 }))).status).toBe(409);
  });
});

describe("GET /api/tickets (Req 34.4, 34.5)", () => {
  beforeEach(async () => {
    await repo.insertTicket(stored({ ticketId: 50, batchTime: new Date("2025-02-01T08:00:00Z") }));
    await repo.insertTicket(stored({ ticketId: 51, batchTime: new Date("2025-02-03T08:00:00Z"), ticketStatus: "ARRIVED_POURING", callSign: "TM-02" }));
    await repo.insertTicket(stored({ ticketId: 52, batchTime: new Date("2025-02-02T08:00:00Z"), ticketStatus: "COMPLETED" }));
    await repo.insertTicket(stored({ ticketId: 52, revision: 2, batchTime: new Date("2025-02-02T08:00:00Z"), ticketStatus: "COMPLETED" }));
    await repo.upsertPour({
      ticketId: 52, at: new Date("2025-02-02T10:00:00Z"), ticketRevision: 2, callSign: "TM-01", orderedTenths: 60,
      pouredTenths: 55, returnedTenths: 5, reasonCode: 1,
    });
  });
  const ids = async (url: string) => ((await json(await get(ticketList, url))).tickets as { ticketId: number }[]).map((t) => t.ticketId);

  it("returns latest revisions by batch time descending with the pour summary", async () => {
    const r = await json(await get(ticketList, "/t"));
    expect(r.tickets.map((t: { ticketId: number }) => t.ticketId)).toEqual([51, 52, 50]);
    expect(r.tickets[1]).toMatchObject({ revision: 2, pour: { orderedTenths: 60, pouredTenths: 55, returnedTenths: 5, reasonCode: 1 } });
    expect(r.tickets[0].pour).toBeNull();
  });

  it("filters by status, call sign and inclusive range, and pages", async () => {
    expect(await ids("/t?status=ARRIVED/POURING")).toEqual([51]);
    expect(await ids("/t?callSign=TM-02")).toEqual([51]);
    expect(await ids("/t?from=2025-02-02T08:00:00Z&to=2025-02-03T08:00:00Z")).toEqual([51, 52]);
    expect(await ids("/t?limit=1&offset=1")).toEqual([52]);
  });

  it.each([
    ["status", "/t?status=BOGUS"], ["from", "/t?from=yesterday"], ["to", "/t?to=2025-02-30T00:00:00Z"],
    ["limit", "/t?limit=0"], ["offset", "/t?offset=-1"], ["callSign", "/t?callSign=a%20b"],
    ["from", "/t?from=2025-03-01T00:00:00Z&to=2025-02-01T00:00:00Z"],
  ])("400 names %s", async (field, url) => {
    const r = await get(ticketList, url);
    expect(r.status).toBe(400);
    expect(await json(r)).toMatchObject({ field });
  });
});

describe("GET, PUT, cancel and status (Req 34.2, 34.3, 34.6, 34.8)", () => {
  beforeEach(async () => {
    await repo.insertTicket(stored({ ticketId: 60, ticketStatus: "SENT" }));
  });

  it("GET returns the latest revision, history, attempts and the Pour Record", async () => {
    await repo.upsertPour({ ticketId: 60, at: new Date(), ticketRevision: 1, callSign: "TM-01", orderedTenths: 60 });
    const r = await get(ticketGet, "/t/60", { ticketId: "60" });
    expect(r.status).toBe(200);
    expect(await json(r)).toMatchObject({ ticket: { ticketId: 60 }, revisions: [{ revision: 1 }], attempts: [], pour: { ticketId: 60 } });
  });

  it("GET 404 for an unknown ticket and 400 for a bad id", async () => {
    expect((await get(ticketGet, "/t/99", { ticketId: "99" })).status).toBe(404);
    expect(await json(await get(ticketGet, "/t/x", { ticketId: "x" }))).toMatchObject({ field: "ticketId" });
  });

  it("PUT stores revision 2 and 200", async () => {
    const r = await send(ticketPut, "PUT", "/t/60", body({ customer: "New Co" }), { ticketId: "60" });
    expect(r.status).toBe(200);
    expect(await json(r)).toMatchObject({ ticketId: 60, revision: 2, customer: "New Co", ticketStatus: "CREATED", deliveryState: "PENDING" });
  });

  it("PUT 400 names the field, 404 unknown, 409 for a completed ticket", async () => {
    expect(await json(await send(ticketPut, "PUT", "/t/60", body({ volumeM3: 0 }), { ticketId: "60" }))).toMatchObject({ field: "volumeM3" });
    expect((await send(ticketPut, "PUT", "/t/99", body(), { ticketId: "99" })).status).toBe(404);
    await repo.insertTicket(stored({ ticketId: 61, ticketStatus: "COMPLETED" }));
    expect((await send(ticketPut, "PUT", "/t/61", body(), { ticketId: "61" })).status).toBe(409);
  });

  it("cancel stores a cancellation revision, 404 unknown, 409 when already cancelled", async () => {
    const r = await send(ticketCancel, "POST", "/t/60/cancel", undefined, { ticketId: "60" });
    expect(r.status).toBe(200);
    expect(await json(r)).toMatchObject({ revision: 2, action: "CANCEL", ticketStatus: "CANCELLED" });
    expect((await send(ticketCancel, "POST", "/c", undefined, { ticketId: "60" })).status).toBe(409);
    expect((await send(ticketCancel, "POST", "/c", undefined, { ticketId: "99" })).status).toBe(404);
  });

  it("status marks ARRIVED/POURING then COMPLETED, COMPLETED again is a 200 no-op", async () => {
    const patch = (status: unknown, id = "60") => send(ticketStatus, "PATCH", "/s", { status }, { ticketId: id });
    expect(await json(await patch("ARRIVED/POURING"))).toMatchObject({ ticketStatus: "ARRIVED_POURING" });
    expect(await json(await patch("COMPLETED"))).toMatchObject({ ticketStatus: "COMPLETED" });
    expect((await patch("COMPLETED")).status).toBe(200);
    expect((await patch("ARRIVED/POURING")).status).toBe(409);
    expect((await patch("COMPLETED", "99")).status).toBe(404);
    const bad = await patch("CANCELLED");
    expect(bad.status).toBe(400);
    expect(await json(bad)).toMatchObject({ field: "status" });
  });
});

describe("POST /api/tickets/{ticketId}/resend (Req 34.7)", () => {
  it("202 for an UNDELIVERED ticket, resetting it to PENDING", async () => {
    await repo.insertTicket(stored({ ticketId: 70, deliveryState: "UNDELIVERED", attemptCount: 5 }));
    const r = await send(ticketResend, "POST", "/r", undefined, { ticketId: "70" });
    expect(r.status).toBe(202);
    expect(await json(r)).toMatchObject({ ticketId: 70, deliveryState: "PENDING", attemptCount: 0 });
  });

  it("404 unknown, 409 when not UNDELIVERED, 400 for a bad id", async () => {
    await repo.insertTicket(stored({ ticketId: 71, deliveryState: "DELIVERED" }));
    expect((await send(ticketResend, "POST", "/r", undefined, { ticketId: "99" })).status).toBe(404);
    expect((await send(ticketResend, "POST", "/r", undefined, { ticketId: "71" })).status).toBe(409);
    expect((await send(ticketResend, "POST", "/r", undefined, { ticketId: "0" })).status).toBe(400);
  });
});

describe("GET /api/tickets/pending (Req 32.4)", () => {
  it("returns the PENDING and UNDELIVERED latest revisions of the call sign and records presence", async () => {
    await repo.insertTicket(stored({ ticketId: 80, deliveryState: "PENDING" }));
    await repo.insertTicket(stored({ ticketId: 81, deliveryState: "UNDELIVERED" }));
    await repo.insertTicket(stored({ ticketId: 82, deliveryState: "DELIVERED" }));
    await repo.insertTicket(stored({ ticketId: 83, deliveryState: "PENDING", callSign: "TM-02" }));
    await repo.insertTicket(stored({ ticketId: 84, revision: 1, deliveryState: "PENDING" }));
    await repo.insertTicket(stored({ ticketId: 84, revision: 2, deliveryState: "DELIVERED" }));
    expect(services.sync!.hasPresence("TM-01")).toBe(false);
    const r = await get(ticketPending, "/p?callSign=TM-01");
    expect(r.status).toBe(200);
    expect(((await json(r)).tickets as TicketRow[]).map((t) => t.ticketId)).toEqual([80, 81]);
    expect(services.sync!.hasPresence("TM-01")).toBe(true);
    expect(services.sync!.hasPresence("TM-02")).toBe(false);
  });

  it("drains the push queue", async () => {
    await repo.insertTicket(stored({ ticketId: 9 }));
    services.ticketPush!.push("TM-01", (await repo.getTicketLatest(9))!);
    await get(ticketPending, "/p?callSign=TM-01");
    expect(services.ticketPush!.take("TM-01")).toEqual([]);
  });

  it("400 names callSign when missing, malformed or not provisioned", async () => {
    for (const url of ["/p", "/p?callSign=a%20b", "/p?callSign=ZZZ-99"]) {
      const r = await get(ticketPending, url);
      expect(r.status).toBe(400);
      expect(await json(r)).toMatchObject({ field: "callSign" });
    }
  });
});

describe("GET /api/tickets/stream (Req 32.3, 32.4)", () => {
  it("sends the pending set first, holds presence while open and releases it on abort", async () => {
    await repo.insertTicket(stored({ ticketId: 90, deliveryState: "PENDING" }));
    await repo.insertTicket(stored({ ticketId: 91, deliveryState: "UNDELIVERED" }));
    await repo.insertTicket(stored({ ticketId: 92, deliveryState: "DELIVERED" }));
    const ac = new AbortController();
    const res = await ticketStream(new Request("http://x/s?callSign=TM-01", { signal: ac.signal }), ctx() as never);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("text/event-stream");
    const reader = res.body!.getReader();
    const text = await readUntil(reader, '"ticketId":91');
    expect(text.startsWith("retry: 5000")).toBe(true);
    expect(dataLines(text).map((t) => t.ticketId)).toEqual([90, 91]);
    expect(services.sync!.hasPresence("TM-01")).toBe(true);
    ac.abort();
    expect(services.sync!.hasPresence("TM-01")).toBe(false);
  });

  it("receives a ticket created after it opened, pushed over the internet", async () => {
    const ac = new AbortController();
    const res = await ticketStream(new Request("http://x/s?callSign=TM-01", { signal: ac.signal }), ctx() as never);
    const reader = res.body!.getReader();
    const acc = { s: "" };
    await readUntil(reader, "retry: 5000", acc);
    const created = await json(await send(ticketCreate, "POST", "/t", body()));
    await readUntil(reader, '"customer":"Acme Builders"', acc); // sender pushes after commit through setImmediate (Req 32.1)
    const got = dataLines(acc.s);
    expect(got.at(-1)).toMatchObject({ ticketId: created.ticketId, revision: 1, callSign: "TM-01" });
    const attempts = await repo.listDeliveryAttempts(created.ticketId);
    expect(attempts[0]).toMatchObject({ transport: "INTERNET", result: "PUSHED" });
    ac.abort();
  });

  it("sends a named config event with the new version after a configuration change, and none after abort (Req 13.10)", async () => {
    const ac = new AbortController();
    const res = await ticketStream(new Request("http://x/s?callSign=TM-01", { signal: ac.signal }), ctx() as never);
    const reader = res.body!.getReader();
    const acc = { s: "" };
    await readUntil(reader, "retry: 5000", acc);
    await services.config.activate(structuredClone(systemConfig) as never, 7, "SNAPSHOT");
    await readUntil(reader, 'event: config\ndata: {"version":7}\n\n', acc);
    expect(configEvents(acc.s)).toEqual([{ version: 7 }]);
    expect(dataLines(acc.s)).toEqual([]);
    ac.abort();
    // The config listener is gone after abort: a later change must not throw into a closed stream.
    await expect(services.config.activate(structuredClone(systemConfig) as never, 8, "SNAPSHOT")).resolves.toBe(true);
  });

  it("releases presence when the client cancels the stream", async () => {
    const res = await ticketStream(new Request("http://x/s?callSign=TM-01"), ctx() as never);
    expect(services.sync!.hasPresence("TM-01")).toBe(true);
    await res.body!.cancel();
    expect(services.sync!.hasPresence("TM-01")).toBe(false);
  });

  it("400 names callSign and opens no presence", async () => {
    for (const url of ["/s", "/s?callSign=ZZZ-99"]) {
      const r = await get(ticketStream, url);
      expect(r.status).toBe(400);
      expect(await json(r)).toMatchObject({ field: "callSign" });
    }
    expect(services.sync!.hasPresence("TM-01")).toBe(false);
  });
});

describe("503 (Req 34.11)", () => {
  it("every ticket route answers 503 when no services are registered", async () => {
    services.repo = undefined;
    services.tickets = undefined;
    services.downlink = undefined;
    services.ticketPush = undefined;
    const p = { ticketId: "1" };
    const statuses = [
      (await send(ticketCreate, "POST", "/t", body())).status,
      (await get(ticketList, "/t")).status,
      (await get(ticketGet, "/t/1", p)).status,
      (await send(ticketPut, "PUT", "/t/1", body(), p)).status,
      (await send(ticketCancel, "POST", "/c", undefined, p)).status,
      (await send(ticketResend, "POST", "/r", undefined, p)).status,
      (await send(ticketStatus, "PATCH", "/s", { status: "COMPLETED" }, p)).status,
      (await get(ticketPending, "/p?callSign=TM-01")).status,
      (await get(ticketStream, "/s?callSign=TM-01")).status,
    ];
    expect(statuses).toEqual(Array(9).fill(503));
  });

  it("answers 503 when MySQL is down", async () => {
    const down = Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" });
    repo.listTicketsLatest = async () => { throw down; };
    expect((await get(ticketList, "/t")).status).toBe(503);
    expect((await get(ticketPending, "/p?callSign=TM-01")).status).toBe(503);
    expect((await get(ticketStream, "/s?callSign=TM-01")).status).toBe(503);
  });
});
