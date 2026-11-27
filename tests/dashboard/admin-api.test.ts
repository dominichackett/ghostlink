import { describe, expect, it } from "vitest";
import { adminMessages } from "../../src/copy/terms";
import { AdminApi, CSRF_HEADER, describeFailure, type FetchLike } from "../../src/dashboard/settings/admin-api";
import { CSRF_HEADER as SERVER_CSRF_HEADER } from "../../src/server/admin/session";

// Admin API client with a fake fetch (ghostlink-admin-maps task 17.2; Req 8.19, 9.2, 9.13, 9.15, 9.17, 10.7, 12.6).

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

const reply = (status: number, body: unknown, headers: Record<string, string> = {}): Response =>
  new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });

/** A fake `fetch` that answers from a queue and records every request. */
function fake(...answers: Array<Response | Error>) {
  const calls: Call[] = [];
  const queue = [...answers];
  const fetch: FetchLike = async (url, init) => {
    calls.push({
      url, method: init?.method ?? "GET",
      headers: { ...(init?.headers as Record<string, string> | undefined) },
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
    });
    const next = queue.shift();
    if (!next) throw new Error("no answer queued");
    if (next instanceof Error) throw next;
    return next;
  };
  return { calls, fetch };
}

const NOW = Date.parse("2025-03-12T18:32:07Z"); // 14:32:07 in America/Port_of_Spain

describe("CSRF header", () => {
  it("is the header the server checks", () => {
    expect(CSRF_HEADER).toBe(SERVER_CSRF_HEADER);
    expect(CSRF_HEADER).toBe("X-GhostLink-CSRF");
  });

  it("is learned from the status answer, sent on later requests, and kept out of the first one", async () => {
    const { calls, fetch } = fake(
      reply(200, { accountsExist: true, authenticated: true, databaseAvailable: true, username: "admin", mustChangePassword: false, csrfToken: "tok-1" }),
      reply(200, { version: 7, changed: true }),
    );
    const api = new AdminApi({ fetch });
    expect(api.csrfToken).toBeNull();
    const status = await api.status();
    expect(status).toEqual({ ok: true, data: { accountsExist: true, authenticated: true, databaseAvailable: true, username: "admin", mustChangePassword: false } });
    // The token is not part of the status the page sees, only of the client's memory.
    expect(JSON.stringify(status)).not.toContain("tok-1");
    expect(api.csrfToken).toBe("tok-1");
    await api.change({ part: "hydration", action: "update", value: { maxConcreteAgeMin: 90, warningThresholdMin: 30 }, baseVersion: 6 });
    expect(calls[0]!.headers[CSRF_HEADER]).toBeUndefined();
    expect(calls[1]!.headers[CSRF_HEADER]).toBe("tok-1");
  });

  it("is learned from the sign-in answer, and dropped by sign-out and by a 401", async () => {
    const { fetch } = fake(
      reply(200, { username: "admin", mustChangePassword: true, csrfToken: "tok-2" }),
      reply(200, { signedOut: true }),
      reply(200, { username: "admin", mustChangePassword: false, csrfToken: "tok-3" }),
      reply(401, { error: "No valid administrator session. Sign in again.", code: "UNAUTHENTICATED" }),
    );
    const api = new AdminApi({ fetch });
    expect(await api.signIn("admin", "pw")).toEqual({ ok: true, data: { username: "admin", mustChangePassword: true } });
    expect(api.csrfToken).toBe("tok-2");
    await api.signOut();
    expect(api.csrfToken).toBeNull();
    await api.signIn("admin", "pw");
    expect(api.csrfToken).toBe("tok-3");
    await api.config();
    expect(api.csrfToken).toBeNull();
  });

  it("is not kept when the status says no session", async () => {
    const { fetch } = fake(
      reply(200, { accountsExist: true, authenticated: true, databaseAvailable: true, username: "a", mustChangePassword: false, csrfToken: "x" }),
      reply(200, { accountsExist: true, authenticated: false, databaseAvailable: true }),
    );
    const api = new AdminApi({ fetch });
    await api.status();
    await api.status();
    expect(api.csrfToken).toBeNull();
  });
});

describe("requests", () => {
  const signedIn = () => reply(200, { username: "admin", mustChangePassword: false, csrfToken: "tok" });

  it("send sign-in and password change as JSON on the paths of the Admin API", async () => {
    const { calls, fetch } = fake(signedIn(), reply(200, { changed: true }));
    const api = new AdminApi({ fetch });
    await api.signIn("admin", "secret-1");
    await api.changePassword("secret-1", "secret-2");
    expect(calls[0]).toMatchObject({ url: "/api/admin/session", method: "POST", body: { username: "admin", password: "secret-1" } });
    expect(calls[1]).toMatchObject({ url: "/api/admin/password", method: "POST", body: { currentPassword: "secret-1", newPassword: "secret-2" } });
    expect(calls[1]!.headers["Content-Type"]).toBe("application/json");
  });

  it("put the key of a create in the key body field and send baseVersion", async () => {
    const { calls, fetch } = fake(signedIn(), reply(200, { version: 5, changed: true }));
    const api = new AdminApi({ fetch });
    await api.signIn("admin", "pw");
    const r = await api.change({ part: "callSigns", action: "create", key: "MIX-09", value: { vehicleClass: "READY_MIX" }, baseVersion: 4 });
    expect(r).toEqual({ ok: true, data: { version: 5, changed: true } });
    expect(calls[1]).toMatchObject({
      url: "/api/admin/config/callSigns", method: "POST", body: { key: "MIX-09", value: { vehicleClass: "READY_MIX" }, baseVersion: 4 },
    });
  });

  it("update a singleton part with PUT /config/{part}, and a table entity with PUT /config/{part}/{key}", async () => {
    const { calls, fetch } = fake(reply(200, { version: 2, changed: true }), reply(200, { version: 3, changed: true }), reply(200, { version: 4, changed: true }));
    const api = new AdminApi({ fetch });
    await api.change({ part: "map", action: "update", value: { west: -61.95 }, baseVersion: 1 });
    await api.change({ part: "callSigns", action: "update", key: "MIX-01", value: {}, baseVersion: 2 });
    await api.change({ part: "lowStock", action: "update", key: "BLOCK_PLANT|QUARTZITE", value: { tons: 50 }, baseVersion: 3 });
    expect(calls.map((c) => [c.method, c.url])).toEqual([
      ["PUT", "/api/admin/config/map"],
      ["PUT", "/api/admin/config/callSigns/MIX-01"],
      ["PUT", "/api/admin/config/lowStock/BLOCK_PLANT%7CQUARTZITE"],
    ]);
    expect(calls[0]!.body).toEqual({ value: { west: -61.95 }, baseVersion: 1 });
  });

  it("delete, retire and restore on the entity path, with baseVersion and the confirmation flag", async () => {
    const { calls, fetch } = fake(...Array.from({ length: 3 }, () => reply(200, { version: 9, changed: true })));
    const api = new AdminApi({ fetch });
    await api.change({ part: "sites", action: "delete", key: "COUVA", baseVersion: 8 });
    await api.change({ part: "callSigns", action: "retire", key: "MIX-01", baseVersion: 8, confirmed: true });
    await api.change({ part: "returnReasons", action: "restore", key: "3", baseVersion: 8 });
    expect(calls.map((c) => [c.method, c.url])).toEqual([
      ["DELETE", "/api/admin/config/sites/COUVA"],
      ["POST", "/api/admin/config/callSigns/MIX-01/retire"],
      ["POST", "/api/admin/config/returnReasons/3/restore"],
    ]);
    expect(calls[0]!.body).toEqual({ baseVersion: 8 });
    expect(calls[1]!.body).toEqual({ baseVersion: 8, confirmed: true });
  });

  it("never sends an actor, whatever the caller passes in the value", async () => {
    const { calls, fetch } = fake(reply(200, { version: 2, changed: false }));
    await new AdminApi({ fetch }).change({ part: "hydration", action: "update", value: { maxConcreteAgeMin: 90 }, baseVersion: 1 });
    expect(Object.keys(calls[0]!.body as object).sort()).toEqual(["baseVersion", "value"]);
  });

  it("send the audit filters as a query and encode account names", async () => {
    const { calls, fetch } = fake(reply(200, { entries: [], nextCursor: null }), reply(200, { deleted: true }), reply(200, { account: {}, temporaryPassword: "T" }));
    const api = new AdminApi({ fetch });
    await api.audit({ part: "map", actor: "ann", limit: 200 });
    await api.deleteAccount("a b");
    await api.resetPassword("a.b");
    expect(calls[0]!.url).toBe("/api/admin/audit?part=map&actor=ann&limit=200");
    expect(calls[1]).toMatchObject({ method: "DELETE", url: "/api/admin/accounts/a%20b" });
    expect(calls[2]).toMatchObject({ method: "POST", url: "/api/admin/accounts/a.b/reset-password" });
  });
});

describe("status to message mapping", () => {
  const err = (status: number, body: unknown, retryAfter: string | null = null, purpose: "signin" | "other" = "other") =>
    describeFailure(status, body, retryAfter, purpose, NOW);

  it("gives every 401 of the sign-in the one generic message, whatever the server says (Req 9.2)", () => {
    const bodies = [
      { error: "No such user.", code: "INVALID_CREDENTIALS" }, { error: "Account disabled." }, { error: "Wrong password." }, undefined, "text",
    ];
    const messages = bodies.map((b) => err(401, b, null, "signin").message);
    expect(new Set(messages)).toEqual(new Set([adminMessages.signInFailed]));
    expect(err(401, {}, null, "signin").kind).toBe("signin");
  });

  it("says the session ended on a 401 of any other request", () => {
    expect(err(401, { error: "x", code: "UNAUTHENTICATED" })).toMatchObject({ status: 401, kind: "session", message: adminMessages.sessionEnded });
  });

  it("shows the lockout end in 24-hour America/Port_of_Spain time (Req 9.22)", () => {
    const e = err(429, { error: "locked", code: "LOCKED", lockedUntil: "2025-03-12T18:47:07.000Z" }, "900");
    expect(e).toMatchObject({ status: 429, kind: "locked", lockedUntilMs: Date.parse("2025-03-12T18:47:07Z") });
    expect(e.message).toContain("14:47:07 AST (UTC-4)");
    // 22:05 UTC is 18:05 in Port of Spain: 24-hour, not 6:05 PM.
    expect(err(429, { lockedUntil: "2025-03-12T22:05:00Z" }).message).toContain("18:05:00 AST (UTC-4)");
    expect(err(429, { lockedUntil: "2025-03-12T22:05:00Z" }).message).not.toMatch(/PM|AM/);
  });

  it("falls back to Retry-After for the lockout end, and to a text without time", () => {
    const e = err(429, { error: "locked" }, "900");
    expect(e.lockedUntilMs).toBe(NOW + 900_000);
    expect(e.message).toContain("14:47:07 AST (UTC-4)");
    expect(err(429, { error: "locked" }, null)).toMatchObject({ kind: "locked", message: adminMessages.lockedNoTime });
    expect(err(429, {}, "soon").lockedUntilMs).toBeUndefined();
  });

  it("maps 403 to the cross-site check, the forced password change, or the server's own message", () => {
    expect(err(403, { code: "CSRF", error: "x" })).toMatchObject({ kind: "csrf", message: adminMessages.csrf });
    expect(err(403, { code: "PASSWORD_CHANGE_REQUIRED" })).toMatchObject({ kind: "password-change-required", message: adminMessages.passwordChangeRequired });
    expect(err(403, { code: "CURRENT_PASSWORD_WRONG", error: "The current password is not correct. Enter the current password again." })).toMatchObject({
      kind: "other", code: "CURRENT_PASSWORD_WRONG", message: "The current password is not correct. Enter the current password again.",
    });
    expect(err(403, null).message).toBe(adminMessages.forbidden);
  });

  it("maps 503 to the database message and 5xx to a fixed message that echoes nothing", () => {
    expect(err(503, { error: "boom", code: "DATABASE_UNAVAILABLE" })).toMatchObject({ kind: "database", message: adminMessages.databaseUnavailable });
    const e = err(500, { error: "secret stack trace at line 1" });
    expect(e).toMatchObject({ status: 500, kind: "server", message: adminMessages.server });
    expect(JSON.stringify(e)).not.toContain("secret");
  });

  it("describes a version conflict with the last actor and time (Req 10.7)", () => {
    const e = err(409, { code: "CONFLICT", error: "x", currentVersion: 12, lastActor: "ann", lastAt: "2025-03-12T18:32:07Z" });
    expect(e).toMatchObject({ kind: "conflict", conflict: { currentVersion: 12, lastActor: "ann", lastAt: "2025-03-12T18:32:07Z" } });
    expect(e.message).toContain("by ann");
    expect(e.message).toContain("14:32:07 AST (UTC-4)");
    expect(e.message).toContain("Reload");
    expect(err(409, { code: "CONFLICT", currentVersion: 3 }).message).toBe(adminMessages.versionConflict(null, null));
  });

  it("keeps the confirm-required and other 409 answers with the server's text", () => {
    expect(err(409, { code: "CONFIRM_REQUIRED", error: "Call sign MIX-01 has 2 open tickets. Confirm to retire it anyway." })).toMatchObject({
      kind: "confirm", message: "Call sign MIX-01 has 2 open tickets. Confirm to retire it anyway.",
    });
    expect(err(409, { code: "LAST_ENABLED_ADMIN", error: "At least one enabled administrator must remain." })).toMatchObject({
      kind: "other", code: "LAST_ENABLED_ADMIN", message: "At least one enabled administrator must remain.",
    });
    expect(err(409, {}).message).toBe(adminMessages.conflict);
  });

  it("carries the field messages of a 422 so the form can place them (Req 10.6)", () => {
    const e = err(422, {
      error: "Change is invalid.", code: "INVALID",
      errors: [{ part: "tickets", field: "fragmentSizeBytes", message: "Fragment size is not 16 to 248 bytes. Enter a value from 16 to 248." }],
    });
    expect(e).toMatchObject({ kind: "invalid", errors: [{ part: "tickets", field: "fragmentSizeBytes" }] });
    expect(err(422, { error: "The password is on the list of common passwords.", field: "newPassword", rule: "common" })).toMatchObject({
      kind: "invalid", field: "newPassword", rule: "common",
    });
    expect(err(422, undefined).message).toBe(adminMessages.invalid);
  });

  it("uses the server's text for 400 and 404, with a fixed fallback", () => {
    expect(err(400, { error: "Field baseVersion is missing.", field: "baseVersion" })).toMatchObject({ message: "Field baseVersion is missing.", field: "baseVersion" });
    expect(err(400, null).message).toBe(adminMessages.badRequest);
    expect(err(404, { error: "Configuration part x does not exist." }).message).toBe("Configuration part x does not exist.");
    expect(err(404, null).message).toBe(adminMessages.notFound);
  });
});

describe("failures that need no server", () => {
  it("turns a thrown fetch into a network error and keeps going", async () => {
    const { fetch } = fake(new TypeError("Failed to fetch"));
    const r = await new AdminApi({ fetch }).status();
    expect(r).toEqual({ ok: false, error: { status: 0, kind: "network", message: adminMessages.network } });
  });

  it("survives an answer that is not JSON", async () => {
    const { fetch } = fake(new Response("<html>Bad gateway</html>", { status: 502 }), new Response("not json", { status: 200 }));
    const api = new AdminApi({ fetch });
    expect(await api.status()).toMatchObject({ ok: false, error: { status: 502, kind: "server", message: adminMessages.server } });
    expect(await api.status()).toEqual({ ok: true, data: { accountsExist: false, authenticated: false, databaseAvailable: true } });
  });

  it("reads the unavailable database from a 200 status answer", async () => {
    const { fetch } = fake(reply(200, { accountsExist: false, authenticated: false, databaseAvailable: false }));
    expect(await new AdminApi({ fetch }).status()).toMatchObject({ ok: true, data: { databaseAvailable: false } });
  });

  it("uses the injected clock for a Retry-After lockout", async () => {
    const { fetch } = fake(reply(429, { error: "locked", code: "LOCKED" }, { "Retry-After": "60" }));
    const r = await new AdminApi({ fetch, now: () => NOW }).signIn("admin", "x");
    expect(r).toMatchObject({ ok: false, error: { kind: "locked", lockedUntilMs: NOW + 60_000 } });
  });
});
