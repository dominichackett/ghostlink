import { describe, expect, it } from "vitest";
import {
  ApiError,
  failureToApiError,
  parseDateRange,
  parseIdParam,
  parseIsoUtc,
  parsePaging,
  publishAfterCommit,
  readJsonBody,
  requiredCallSign,
  toErrorResponse,
  unwrapResult,
  withRoute,
} from "../../src/server/http/route-helpers";

const q = (s: string) => new URLSearchParams(s);

function field(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(ApiError);
    expect((e as ApiError).status).toBe(400);
    return (e as ApiError).field;
  }
  throw new Error("expected a 400");
}

describe("parsePaging (Req 21.3)", () => {
  it("applies defaults", () => {
    expect(parsePaging(q(""))).toEqual({ limit: 100, offset: 0 });
  });
  it("parses valid values", () => {
    expect(parsePaging(q("limit=5&offset=10"))).toEqual({ limit: 5, offset: 10 });
  });
  it.each([["limit=0", "limit"], ["limit=abc", "limit"], ["limit=-1", "limit"], ["limit=1001", "limit"], ["offset=-1", "offset"], ["offset=1.5", "offset"]])(
    "rejects %s naming the field",
    (qs, f) => expect(field(() => parsePaging(q(qs)))).toBe(f),
  );
});

describe("parseIsoUtc (Req 21.7)", () => {
  it("accepts UTC times with and without milliseconds", () => {
    expect(parseIsoUtc("2025-03-01T00:00:00Z", "from").toISOString()).toBe("2025-03-01T00:00:00.000Z");
    expect(parseIsoUtc("2025-03-01T10:20:30.5Z", "from").getUTCMilliseconds()).toBe(500);
  });
  it.each(["2025-03-01", "2025-03-01T00:00:00", "2025-03-01T00:00:00+01:00", "2025-02-30T00:00:00Z", "2025-03-01T24:00:00Z", "nope"])(
    "rejects %s",
    (v) => expect(field(() => parseIsoUtc(v, "to"))).toBe("to"),
  );
});

describe("parseDateRange (Req 21.7, 28.12, 34.9)", () => {
  it("returns an empty range when optional bounds are absent", () => {
    expect(parseDateRange(q(""))).toEqual({});
  });
  it("allows equal bounds (inclusive range)", () => {
    const r = parseDateRange(q("from=2025-03-01T00:00:00Z&to=2025-03-01T00:00:00Z"));
    expect(r.from?.getTime()).toBe(r.to?.getTime());
  });
  it("rejects from later than to, naming from", () => {
    expect(field(() => parseDateRange(q("from=2025-03-02T00:00:00Z&to=2025-03-01T00:00:00Z")))).toBe("from");
  });
  it("rejects a malformed bound, naming it", () => {
    expect(field(() => parseDateRange(q("from=2025-03-01T00:00:00Z&to=bad")))).toBe("to");
  });
  it("requires both bounds when asked", () => {
    expect(field(() => parseDateRange(q("from=2025-03-01T00:00:00Z"), { required: true }))).toBe("to");
    expect(field(() => parseDateRange(q(""), { required: true }))).toBe("from");
  });
});

describe("other parameters", () => {
  it("validates call sign", () => {
    expect(requiredCallSign(q("callSign=TRK-01"))).toBe("TRK-01");
    expect(field(() => requiredCallSign(q("")))).toBe("callSign");
    expect(field(() => requiredCallSign(q("callSign=TOOLONGSIGN")))).toBe("callSign");
  });
  it("validates path ids", () => {
    expect(parseIdParam("42", "ticketId")).toBe(42);
    expect(field(() => parseIdParam("0", "ticketId"))).toBe("ticketId");
    expect(field(() => parseIdParam("4x", "id"))).toBe("id");
  });
  it("reads a JSON object body or fails with 400 naming body", async () => {
    const ok = new Request("http://x/", { method: "POST", body: '{"a":1}' });
    expect(await readJsonBody(ok)).toEqual({ a: 1 });
    for (const body of ["{", "[1]", "null"]) {
      const bad = new Request("http://x/", { method: "POST", body });
      await expect(readJsonBody(bad)).rejects.toMatchObject({ status: 400, field: "body" });
    }
  });
});

describe("error mapping", () => {
  it("maps service failures to statuses", () => {
    expect(failureToApiError({ ok: false, status: 400, error: "bad", field: "crc" })).toMatchObject({ status: 400, field: "crc", message: "bad" });
    expect(failureToApiError({ ok: false, status: 503, error: "down" }).status).toBe(503);
    expect(failureToApiError({ ok: false, status: 500, error: "x" }).status).toBe(500);
    expect(failureToApiError({ ok: false, kind: "invalid", field: "newTenths", message: "m" })).toMatchObject({ status: 400, field: "newTenths" });
    expect(failureToApiError({ ok: false, kind: "not_found", message: "m" }).status).toBe(404);
    expect(failureToApiError({ ok: false, kind: "conflict", status: 409, message: "m" })).toMatchObject({ status: 409, field: undefined });
    expect(failureToApiError({ ok: false, status: 404, message: "m" }).status).toBe(404);
  });
  it("unwrapResult returns success and throws on failure", () => {
    const good = { ok: true as const, value: 1 };
    expect(unwrapResult<typeof good | { ok: false; status: 404; message: string }>(good).value).toBe(1);
    expect(() => unwrapResult({ ok: false, status: 404, message: "gone" })).toThrow(ApiError);
  });
  it("toErrorResponse gives JSON bodies and 503 for connection errors", async () => {
    const r400 = toErrorResponse(new ApiError(400, "bad", "limit"));
    expect(r400.status).toBe(400);
    expect(await r400.json()).toEqual({ error: "bad", field: "limit" });
    const r503 = toErrorResponse(Object.assign(new Error("refused"), { code: "ECONNREFUSED" }));
    expect(r503.status).toBe(503);
    expect(toErrorResponse(new Error("boom")).status).toBe(500);
  });
  it("withRoute converts thrown errors", async () => {
    const h = withRoute(() => {
      throw new ApiError(409, "used");
    });
    expect((await h(new Request("http://x/"), {})).status).toBe(409);
    const ok = withRoute(() => Response.json({ a: 1 }));
    expect((await ok(new Request("http://x/"), {})).status).toBe(200);
  });
});

describe("publishAfterCommit", () => {
  it("publishes each event and ignores publish failures", () => {
    const seen: number[] = [];
    publishAfterCommit([1, 2, 3], (e) => {
      if (e === 2) throw new Error("x");
      seen.push(e);
    });
    expect(seen).toEqual([1, 3]);
  });
});
