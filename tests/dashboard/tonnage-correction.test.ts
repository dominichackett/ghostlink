import { describe, expect, it } from "vitest";
import { newCorrectionId, UUID_V4 } from "../../src/dashboard/correction-id";
import {
  createDashboardApi, UNREACHABLE_MESSAGE, type ApiResult, type DashboardApi, type TonnageCorrectionRequest,
} from "../../src/dashboard/panels/api";
import {
  dispatcherMessage, parseTonnageText, TonnageCorrectionSession, validateCorrection, type CorrectionTarget,
} from "../../src/dashboard/panels/tonnage-correction";
import type { Wire } from "../../src/server/sync/messages";

const TARGET: CorrectionTarget = { id: 7, callSign: "DUMP-01", currentTenths: 185, bounds: { minTenths: 50, maxTenths: 300 } };
const ENTRY: Wire = { id: 7, callSign: "DUMP-01", tonnageTenths: 190, tonnageSource: "ENTERED", corrected: true };

/** Scripted api: each call to `correctTonnage` takes the next result and records the request. */
function scriptedApi(...results: ApiResult<Wire>[]): DashboardApi & { requests: TonnageCorrectionRequest[] } {
  const requests: TonnageCorrectionRequest[] = [];
  return {
    requests,
    acknowledgeAlert: async () => ({ ok: true, status: 200, body: {} }),
    tonnageAudit: async () => ({ ok: true, status: 200, body: { audit: [] } }),
    correctTonnage: async (r) => {
      requests.push(r);
      return results.shift() ?? { ok: true, status: 200, body: ENTRY };
    },
  };
}

const fail = (status: number, message: string, field?: string): ApiResult<Wire> => ({ ok: false, status, message, ...(field ? { field } : {}) });

function counterIds(): () => string {
  let n = 0;
  return () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
}

describe("Correction ID (Req 30.7)", () => {
  it("is a UUID v4", () => {
    for (let i = 0; i < 200; i += 1) expect(newCorrectionId()).toMatch(UUID_V4);
    expect(newCorrectionId()).toHaveLength(36);
  });

  it("sets the version and variant bits whatever the random bytes are", () => {
    const zeros = newCorrectionId((b) => b.fill(0x00));
    const ones = newCorrectionId((b) => b.fill(0xff));
    expect(zeros).toBe("00000000-0000-4000-8000-000000000000");
    expect(ones).toBe("ffffffff-ffff-4fff-bfff-ffffffffffff");
  });

  it("differs between calls", () => {
    expect(new Set(Array.from({ length: 100 }, () => newCorrectionId())).size).toBe(100);
  });
});

describe("tonnage correction session (Req 30.4, 30.7, 30.19)", () => {
  it("creates the Correction ID when the dialog opens, and each opening has its own", () => {
    const api = scriptedApi();
    const a = new TonnageCorrectionSession(TARGET, api);
    const b = new TonnageCorrectionSession(TARGET, api);
    expect(a.correctionId).toMatch(UUID_V4);
    expect(b.correctionId).toMatch(UUID_V4);
    expect(a.correctionId).not.toBe(b.correctionId);
  });

  it("sends the new tonnage in tenths with the trimmed dispatcher name", async () => {
    const api = scriptedApi();
    const s = new TonnageCorrectionSession(TARGET, api, counterIds());
    const out = await s.submit("19.0", "  Ann Ali ");
    expect(out).toEqual({ kind: "applied", entry: ENTRY });
    expect(api.requests).toEqual([{ tonnageLogId: 7, correctionId: "00000000-0000-4000-8000-000000000001", newTenths: 190, dispatcher: "Ann Ali" }]);
    expect(s.isApplied).toBe(true);
  });

  it("reuses the Correction ID when the dispatcher retries after a failure", async () => {
    const api = scriptedApi(fail(0, UNREACHABLE_MESSAGE), fail(503, "The database is unavailable. Retry when the server reconnects."), { ok: true, status: 200, body: ENTRY });
    const s = new TonnageCorrectionSession(TARGET, api, counterIds());
    const first = s.correctionId;
    const a = await s.submit("19.0", "Ann");
    const b = await s.submit("19.0", "Ann");
    const c = await s.submit("19.0", "Ann");
    expect(a.kind).toBe("failed");
    expect(b.kind).toBe("failed");
    expect(c.kind).toBe("applied");
    expect(api.requests.map((r) => r.correctionId)).toEqual([first, first, first]);
    expect((a as { message: string }).message).toContain("The same Correction ID is sent");
  });

  it("keeps the same Correction ID after a server 400 on the tonnage and maps it to the tonnage field", async () => {
    const api = scriptedApi(fail(400, "New haul volume 29.0\u00A0yd³ is outside 5.0\u00A0yd³ to 28.0\u00A0yd³ for DUMP-01. Enter a haul volume within that range.", "newTenths"));
    const s = new TonnageCorrectionSession(TARGET, api, counterIds());
    const out = await s.submit("29.0", "Ann");
    expect(out).toEqual({ kind: "invalid", errors: { tonnage: "New haul volume 29.0\u00A0yd³ is outside 5.0\u00A0yd³ to 28.0\u00A0yd³ for DUMP-01. Enter a haul volume within that range." } });
    await s.submit("20.0", "Ann");
    expect(api.requests[0]!.correctionId).toBe(api.requests[1]!.correctionId);
  });

  it("sends nothing when the input is invalid, and keeps the Correction ID", async () => {
    const api = scriptedApi();
    const s = new TonnageCorrectionSession(TARGET, api, counterIds());
    const id = s.correctionId;
    expect((await s.submit("", "Ann")).kind).toBe("invalid");
    expect((await s.submit("20.0", "")).kind).toBe("invalid");
    expect(api.requests).toHaveLength(0);
    expect(s.correctionId).toBe(id);
  });

  it("handles a 409 for a Correction ID first used on another entry: it names the cause and sends a new ID next time (Req 30.19)", async () => {
    const message = "Correction ID 00000000-0000-4000-8000-000000000001 was already used for haul entry 3. Send the correction with a new Correction ID.";
    const api = scriptedApi(fail(409, message));
    const s = new TonnageCorrectionSession(TARGET, api, counterIds());
    const first = s.correctionId;
    const out = await s.submit("19.0", "Ann");
    expect(out.kind).toBe("conflict");
    const text = (out as { message: string }).message;
    expect(text).toContain("Haul entry 7 was not corrected.");
    expect(text).toContain("was already used for haul entry 3");
    expect(text).toContain("new Correction ID");
    expect(s.isApplied).toBe(false);
    expect(s.correctionId).not.toBe(first);

    const retry = await s.submit("19.0", "Ann");
    expect(retry.kind).toBe("applied");
    expect(api.requests.map((r) => r.correctionId)).toEqual([first, s.correctionId]);
  });

  it("names a missing entry on a 404", async () => {
    const api = scriptedApi(fail(404, "Haul entry 7 was not found. Check the entry ID."));
    const out = await new TonnageCorrectionSession(TARGET, api).submit("19.0", "Ann");
    expect(out).toMatchObject({ kind: "failed" });
    expect((out as { message: string }).message).toContain("was not found");
  });
});

describe("tonnage input validation (Req 30.4, 30.9)", () => {
  it("parses tenths exactly, accepts trailing zeros and flags more than one decimal digit", () => {
    expect(parseTonnageText("18.5")).toBe(185);
    expect(parseTonnageText(" 18 ")).toBe(180);
    expect(parseTonnageText("0.7")).toBe(7);
    expect(parseTonnageText("18.50")).toBe(185);
    expect(Number.isInteger(parseTonnageText("18.55"))).toBe(false);
    expect(parseTonnageText("abc")).toBeNaN();
    expect(parseTonnageText("")).toBeNaN();
  });

  it("names only the rule that failed", () => {
    const bounds = TARGET.bounds;
    const msg = (t: string) => {
      const r = validateCorrection(t, "Ann", bounds);
      return r.ok ? null : r.errors.tonnage;
    };
    expect(msg("19.0")).toBeNull();
    expect(msg("18.55")).toBe("Haul volume 18.55\u00A0yd³ has more than one decimal place. Enter it to 0.1\u00A0yd³.");
    expect(msg("31.0")).toBe("Haul volume 31.0\u00A0yd³ is above the 30.0\u00A0yd³ maximum. Enter 30.0\u00A0yd³ or less.");
    expect(msg("2.0")).toBe("Haul volume 2.0\u00A0yd³ is below the 5.0\u00A0yd³ minimum. Enter 5.0\u00A0yd³ or more.");
    expect(msg("x")).toBe("Haul volume is not a number. Enter the haul volume in yd³.");
  });

  it("checks the dispatcher name length", () => {
    expect(dispatcherMessage("Ann")).toBeNull();
    expect(dispatcherMessage("   ")).toContain("is empty");
    expect(dispatcherMessage("x".repeat(64))).toBeNull();
    expect(dispatcherMessage("x".repeat(65))).toBe("Dispatcher name has 65 characters. Enter 64 characters or fewer.");
    const r = validateCorrection("19.0", "", TARGET.bounds);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.errors.tonnage).toBeUndefined();
  });
});

describe("dashboard api", () => {
  type Call = { url: string; init?: { method?: string; headers?: Record<string, string>; body?: string } };
  function fakeFetch(status: number, body: unknown, calls: Call[]) {
    return async (url: string, init?: Call["init"]) => {
      calls.push({ url, init });
      return { ok: status >= 200 && status < 300, status, json: async () => body };
    };
  }

  it("posts the correction body to the entry's corrections route", async () => {
    const calls: Call[] = [];
    const api = createDashboardApi(fakeFetch(200, ENTRY, calls));
    const res = await api.correctTonnage({ tonnageLogId: 7, correctionId: "id-1", newTenths: 190, dispatcher: "Ann" });
    expect(res).toEqual({ ok: true, status: 200, body: ENTRY });
    expect(calls[0]!.url).toBe("/api/tonnage/7/corrections");
    expect(calls[0]!.init!.method).toBe("POST");
    expect(JSON.parse(calls[0]!.init!.body!)).toEqual({ correctionId: "id-1", newTenths: 190, dispatcher: "Ann" });
  });

  it("returns the server message and field of an error, with the status", async () => {
    const api = createDashboardApi(fakeFetch(409, { error: "Correction ID x was already used for haul entry 3. Send the correction with a new Correction ID.", field: undefined }, []));
    const res = await api.correctTonnage({ tonnageLogId: 7, correctionId: "x", newTenths: 190, dispatcher: "Ann" });
    expect(res).toEqual({ ok: false, status: 409, message: "Correction ID x was already used for haul entry 3. Send the correction with a new Correction ID." });
  });

  it("reports an unreachable server with status 0", async () => {
    const api = createDashboardApi(async () => { throw new Error("offline"); });
    expect(await api.tonnageAudit(7)).toEqual({ ok: false, status: 0, message: UNREACHABLE_MESSAGE });
  });

  it("acknowledges through POST /api/alerts/{id}/ack and reads the audit through GET", async () => {
    const calls: Call[] = [];
    const api = createDashboardApi(fakeFetch(200, { audit: [] }, calls));
    await api.acknowledgeAlert(12);
    await api.tonnageAudit(7);
    expect(calls.map((c) => [c.init?.method ?? "GET", c.url])).toEqual([["POST", "/api/alerts/12/ack"], ["GET", "/api/tonnage/7/audit"]]);
  });
});
