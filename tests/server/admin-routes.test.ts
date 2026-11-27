import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GET as accountsGet, POST as accountsPost } from "../../src/app/api/admin/accounts/route";
import { DELETE as accountDelete, PUT as accountPut } from "../../src/app/api/admin/accounts/[username]/route";
import { POST as accountReset } from "../../src/app/api/admin/accounts/[username]/reset-password/route";
import { GET as auditGet } from "../../src/app/api/admin/audit/route";
import { GET as configGet } from "../../src/app/api/admin/config/route";
import { POST as partPost, PUT as partPut } from "../../src/app/api/admin/config/[part]/route";
import { PUT as keyPut } from "../../src/app/api/admin/config/[part]/[key]/route";
import { POST as passwordPost } from "../../src/app/api/admin/password/route";
import { DELETE as sessionDelete, POST as sessionPost } from "../../src/app/api/admin/session/route";
import { GET as statusGet } from "../../src/app/api/admin/status/route";
import { MemoryAccountRepo } from "../../src/server/admin/memory-account-repo";
import type { ScryptParams } from "../../src/server/admin/password";
import { LOCKOUT_DURATION_MS } from "../../src/server/admin/lockout";
import { initServices, resetServices, type Services } from "../../src/server/container";
import { MemoryConfigRepo } from "../../src/server/config/memory-config-repo";
import { InMemoryRepo } from "../../src/server/db/memory-repo";
import { MAX_BODY_BYTES } from "../../src/server/http/admin-handlers";
import { HTTPS_HEADER, REMOTE_ADDR_HEADER, stampTrustedHeaders } from "../../src/server/http/trusted-headers";
import { testConfig } from "../fixtures/test-config";

/**
 * Admin HTTP routes (ghostlink-admin-maps Req 9.3, 9.15, 11.9, 12.1-12.8, 25.11), driven through the route modules
 * with in-memory repos. The MySQL-backed flow is in tests/integration.
 */

const FAST: ScryptParams = { N: 16, r: 1, p: 1 };
const HOST = "gl.lan:3000";
const PW = "correct horse battery";
const NEW_PW = "another long passphrase";
const hydration = (maxConcreteAgeMin: number) => ({ maxConcreteAgeMin, warningThresholdMin: 30 });

let services: Services;
let accounts: MemoryAccountRepo;
let tmp: string;

beforeEach(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ghostlink-admin-routes-"));
  services = await initServices({
    configOptions: { loader: async () => structuredClone(testConfig), snapshotPath: path.join(tmp, "snapshot.json") },
  });
  services.registerIngest({ repo: new InMemoryRepo(), probe: async () => {}, log: () => {} });
  services.registerConfig(new MemoryConfigRepo());
  accounts = new MemoryAccountRepo();
  services.registerAdmin(accounts, { scryptParams: FAST });
  await services.notifyPoolConnected(); // seeds the configuration at version 1
});
afterEach(() => {
  resetServices();
  fs.rmSync(tmp, { recursive: true, force: true });
});

type Ctx = { params: Promise<Record<string, string>> };
type Route = (r: Request, c: never) => Response | Promise<Response>;

interface CallOptions {
  body?: unknown;
  cookie?: string;
  csrf?: string;
  origin?: string | null;
  host?: string;
  headers?: Record<string, string>;
  params?: Record<string, string>;
}

/** A browser-like request: same-origin `Origin` for the `Host` unless told otherwise. */
function call(route: Route, method: string, url: string, o: CallOptions = {}): Promise<Response> {
  const host = o.host ?? HOST;
  const headers: Record<string, string> = { host, [REMOTE_ADDR_HEADER]: "10.0.0.7", ...(o.headers ?? {}) };
  const origin = o.origin === undefined ? `http://${host}` : o.origin;
  if (origin !== null) headers.origin = origin;
  if (o.cookie) headers.cookie = o.cookie;
  if (o.csrf) headers["x-ghostlink-csrf"] = o.csrf;
  const init: RequestInit = { method, headers };
  if (o.body !== undefined) init.body = typeof o.body === "string" ? o.body : JSON.stringify(o.body);
  const ctx: Ctx = { params: Promise.resolve(o.params ?? {}) };
  return Promise.resolve(route(new Request(`http://${host}${url}`, init), ctx as never));
}
const json = async (r: Response) => (await r.json()) as Record<string, any>;

interface Session {
  cookie: string;
  csrf: string;
  username: string;
}

async function seedAdmin(username = "root", password = PW) {
  const r = await services.admin!.createFirstAccountFromHost(username, password, "tester");
  if (!r.ok) throw new Error(r.code);
}
async function signIn(username = "root", password = PW): Promise<Session> {
  const r = await call(sessionPost, "POST", "/api/admin/session", { body: { username, password } });
  expect(r.status).toBe(200);
  const setCookie = r.headers.get("set-cookie")!;
  const body = await json(r);
  return { cookie: setCookie.split(";")[0]!, csrf: body.csrfToken as string, username };
}
const write = (route: Route, method: string, url: string, s: Session, body?: unknown, params?: Record<string, string>) =>
  call(route, method, url, { cookie: s.cookie, csrf: s.csrf, body, params });
const read = (route: Route, url: string, s: Session) => call(route, "GET", url, { cookie: s.cookie });

describe("GET /api/admin/status (Req 12.1)", () => {
  it("needs no session and reports no account before the first one exists", async () => {
    const r = await call(statusGet, "GET", "/api/admin/status");
    expect(r.status).toBe(200);
    expect(await json(r)).toEqual({ accountsExist: false, authenticated: false, databaseAvailable: true });
  });

  it("returns the session user and the CSRF Token for a signed-in caller", async () => {
    await seedAdmin();
    const s = await signIn();
    const body = await json(await read(statusGet, "/api/admin/status", s));
    expect(body).toMatchObject({ accountsExist: true, authenticated: true, username: "root", mustChangePassword: false, csrfToken: s.csrf });
  });
});

describe("every response (Req 12.8)", () => {
  it("sends Cache-Control: no-store on success and on each error status", async () => {
    await seedAdmin();
    const s = await signIn();
    const responses = [
      await call(statusGet, "GET", "/api/admin/status"),
      await call(accountsGet, "GET", "/api/admin/accounts"), // 401
      await call(accountsPost, "POST", "/api/admin/accounts", { cookie: s.cookie, body: { username: "bob" } }), // 403
      await write(accountsPost, "POST", "/api/admin/accounts", s, "{nope"), // 400
      await read(accountsGet, "/api/admin/accounts", s), // 200
    ];
    expect(responses.map((r) => r.status)).toEqual([200, 401, 403, 400, 200]);
    for (const r of responses) expect(r.headers.get("cache-control")).toBe("no-store");
  });
});

describe("sign-in and cookie (Req 9.1-9.4)", () => {
  it("sets HttpOnly, SameSite=Strict and Path=/ with no expiry, and no Secure over HTTP", async () => {
    await seedAdmin();
    const r = await call(sessionPost, "POST", "/api/admin/session", { body: { username: "root", password: PW } });
    const cookie = r.headers.get("set-cookie")!;
    expect(cookie).toMatch(/^ghostlink_admin=[A-Za-z0-9_-]{43};/);
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Strict");
    expect(cookie).toContain("Path=/");
    expect(cookie).not.toMatch(/expires|max-age|secure/i);
    expect(await json(r)).toMatchObject({ username: "root", mustChangePassword: false });
  });

  it("adds Secure when the server saw a TLS socket", async () => {
    await seedAdmin();
    const r = await call(sessionPost, "POST", "/api/admin/session", {
      body: { username: "root", password: PW }, headers: { [HTTPS_HEADER]: "1" }, origin: `https://${HOST}`,
    });
    expect(r.status).toBe(200);
    expect(r.headers.get("set-cookie")).toContain("Secure");
  });

  it("answers every 401 with the same message and rejects a sign-in from another origin", async () => {
    await seedAdmin();
    const wrong = await call(sessionPost, "POST", "/api/admin/session", { body: { username: "root", password: "wrong password!" } });
    const unknown = await call(sessionPost, "POST", "/api/admin/session", { body: { username: "nobody", password: "wrong password!" } });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect((await json(wrong)).error).toBe((await json(unknown)).error);
    const evil = await call(sessionPost, "POST", "/api/admin/session", { body: { username: "root", password: PW }, origin: "http://evil.example" });
    expect(evil.status).toBe(403);
  });

  it("returns 429 with Retry-After during a Lockout and 400 for a body that is not text fields", async () => {
    await seedAdmin();
    for (let i = 0; i < 5; i += 1) {
      expect((await call(sessionPost, "POST", "/api/admin/session", { body: { username: "root", password: "wrong password!" } })).status).toBe(401);
    }
    const locked = await call(sessionPost, "POST", "/api/admin/session", { body: { username: "root", password: PW } });
    expect(locked.status).toBe(429);
    const retry = Number(locked.headers.get("retry-after"));
    expect(retry).toBeGreaterThan(0);
    expect(retry).toBeLessThanOrEqual(LOCKOUT_DURATION_MS / 1000);
    const bad = await call(sessionPost, "POST", "/api/admin/session", { body: { username: 7, password: PW } });
    expect(bad.status).toBe(400);
    expect(await json(bad)).toMatchObject({ field: "username" });
  });

  it("signs out, clears the cookie and then answers 401", async () => {
    await seedAdmin();
    const s = await signIn();
    const out = await write(sessionDelete, "DELETE", "/api/admin/session", s);
    expect(out.status).toBe(200);
    expect(out.headers.get("set-cookie")).toMatch(/ghostlink_admin=;.*Max-Age=0/);
    expect((await read(accountsGet, "/api/admin/accounts", s)).status).toBe(401);
  });
});

describe("guards (Req 9.13, 9.15, 12.6)", () => {
  it("401 without a session, for GET and for a write", async () => {
    await seedAdmin();
    expect((await call(accountsGet, "GET", "/api/admin/accounts")).status).toBe(401);
    expect((await call(configGet, "GET", "/api/admin/config")).status).toBe(401);
    expect((await call(auditGet, "GET", "/api/admin/audit")).status).toBe(401);
    expect((await call(accountsPost, "POST", "/api/admin/accounts", { body: { username: "bob" } })).status).toBe(401);
  });

  it("403 for a missing or wrong CSRF Token, and a GET needs none", async () => {
    await seedAdmin();
    const s = await signIn();
    const body = { username: "bob" };
    const missing = await call(accountsPost, "POST", "/api/admin/accounts", { cookie: s.cookie, body });
    const wrong = await call(accountsPost, "POST", "/api/admin/accounts", { cookie: s.cookie, csrf: "x".repeat(43), body });
    expect(missing.status).toBe(403);
    expect(wrong.status).toBe(403);
    expect((await read(accountsGet, "/api/admin/accounts", s)).status).toBe(200);
    expect(await json(await read(accountsGet, "/api/admin/accounts", s))).toMatchObject({ accounts: [{ username: "root" }] });
  });

  it.each([
    ["a missing Origin", null],
    ["Origin null", "null"],
    ["another host", "http://evil.example"],
    ["the right host on the wrong scheme", `https://${HOST}`],
    ["the right host on another port", "http://gl.lan:3001"],
  ])("403 for %s", async (_name, origin) => {
    await seedAdmin();
    const s = await signIn();
    const r = await call(accountsPost, "POST", "/api/admin/accounts", { cookie: s.cookie, csrf: s.csrf, origin, body: { username: "bob" } });
    expect(r.status).toBe(403);
    expect(await json(r)).toMatchObject({ code: "CSRF" });
  });

  it("accepts a request from another LAN host when the Origin matches the Host header (no hard-coded localhost)", async () => {
    await seedAdmin();
    const s = await signIn();
    for (const host of ["192.168.1.20:3000", "dispatch-pc:3000", "localhost:3000"]) {
      const r = await call(accountsGet, "GET", "/api/admin/accounts", { cookie: s.cookie, host });
      expect(r.status).toBe(200);
    }
    const r = await call(accountsPost, "POST", "/api/admin/accounts", {
      cookie: s.cookie, csrf: s.csrf, host: "192.168.1.20:3000", body: { username: "lan.user" },
    });
    expect(r.status).toBe(201);
  });

  it("400 for a body over 64 KB, for invalid JSON and for a non-object body", async () => {
    await seedAdmin();
    const s = await signIn();
    const big = JSON.stringify({ username: "bob", pad: "x".repeat(MAX_BODY_BYTES) });
    expect(big.length).toBeGreaterThan(MAX_BODY_BYTES);
    const tooBig = await write(accountsPost, "POST", "/api/admin/accounts", s, big);
    expect(tooBig.status).toBe(400);
    expect((await json(tooBig)).error).toContain("64 KB");
    expect((await write(accountsPost, "POST", "/api/admin/accounts", s, "{nope")).status).toBe(400);
    expect((await write(accountsPost, "POST", "/api/admin/accounts", s, "[1]")).status).toBe(400);
    const atLimit = JSON.stringify({ username: "bob", pad: "x".repeat(MAX_BODY_BYTES - 40) });
    expect(atLimit.length).toBeLessThanOrEqual(MAX_BODY_BYTES);
    expect((await write(accountsPost, "POST", "/api/admin/accounts", s, atLimit)).status).toBe(201);
  });
});

describe("forced password change (Req 25.11)", () => {
  it("403 PASSWORD_CHANGE_REQUIRED everywhere except status, sign-out and the password change", async () => {
    await seedAdmin();
    const root = await signIn();
    const created = await json(await write(accountsPost, "POST", "/api/admin/accounts", root, { username: "dora" }));
    const temp = created.temporaryPassword as string;
    const dora = await signIn("dora", temp);

    const blocked = [
      await read(accountsGet, "/api/admin/accounts", dora),
      await read(configGet, "/api/admin/config", dora),
      await read(auditGet, "/api/admin/audit", dora),
      await write(accountsPost, "POST", "/api/admin/accounts", dora, { username: "x1" }),
      await write(partPut, "PUT", "/api/admin/config/hydration", dora, { baseVersion: 1, value: hydration(100) }, { part: "hydration" }),
    ];
    for (const r of blocked) {
      expect(r.status).toBe(403);
      expect(await json(r)).toMatchObject({ code: "PASSWORD_CHANGE_REQUIRED" });
    }
    expect(await json(await read(statusGet, "/api/admin/status", dora))).toMatchObject({ authenticated: true, mustChangePassword: true });

    const changed = await write(passwordPost, "POST", "/api/admin/password", dora, { currentPassword: temp, newPassword: NEW_PW });
    expect(changed.status).toBe(200);
    expect((await read(accountsGet, "/api/admin/accounts", dora)).status).toBe(200);
  });

  it("lets a session that must change its password sign out", async () => {
    await seedAdmin();
    const root = await signIn();
    const temp = (await json(await write(accountsPost, "POST", "/api/admin/accounts", root, { username: "dora" }))).temporaryPassword as string;
    const dora = await signIn("dora", temp);
    expect((await write(sessionDelete, "DELETE", "/api/admin/session", dora)).status).toBe(200);
  });

  it("422 for a new password that breaks the policy, 403 for a wrong current password", async () => {
    await seedAdmin();
    const s = await signIn();
    const short = await write(passwordPost, "POST", "/api/admin/password", s, { currentPassword: PW, newPassword: "short" });
    expect(short.status).toBe(422);
    expect(await json(short)).toMatchObject({ code: "PASSWORD_POLICY", field: "newPassword" });
    const wrong = await write(passwordPost, "POST", "/api/admin/password", s, { currentPassword: "not the password", newPassword: NEW_PW });
    expect(wrong.status).toBe(403);
    expect(await json(wrong)).toMatchObject({ code: "CURRENT_PASSWORD_WRONG" });
  });
});

describe("account routes (Req 25)", () => {
  it("returns the Temporary Password only in the create and reset responses, never in a list or the audit", async () => {
    await seedAdmin();
    const s = await signIn();
    const created = await write(accountsPost, "POST", "/api/admin/accounts", s, { username: "Dora" });
    expect(created.status).toBe(201);
    const c = await json(created);
    expect(c.temporaryPassword).toHaveLength(16);
    expect(c.account).toEqual({ username: "dora", enabled: true, mustChangePassword: true, createdBy: "root" });

    const reset = await json(await write(accountReset, "POST", "/api/admin/accounts/dora/reset-password", s, undefined, { username: "dora" }));
    expect(reset.temporaryPassword).toHaveLength(16);
    expect(reset.temporaryPassword).not.toBe(c.temporaryPassword);

    const list = JSON.stringify(await json(await read(accountsGet, "/api/admin/accounts", s)));
    const audit = JSON.stringify(await accounts.readAudit());
    for (const secret of [c.temporaryPassword, reset.temporaryPassword, PW]) {
      expect(list).not.toContain(secret);
      expect(audit).not.toContain(secret);
    }
    expect(list).not.toMatch(/hash|scrypt/i);
  });

  it("disables, enables and deletes, with 409 for the last enabled administrator and 404 for an unknown name", async () => {
    await seedAdmin();
    const s = await signIn();
    await write(accountsPost, "POST", "/api/admin/accounts", s, { username: "dora" });
    const disable = await write(accountPut, "PUT", "/api/admin/accounts/dora", s, { enabled: false }, { username: "dora" });
    expect(disable.status).toBe(200);
    expect((await json(disable)).account).toMatchObject({ username: "dora", enabled: false });
    expect((await write(accountPut, "PUT", "/api/admin/accounts/dora", s, { enabled: true }, { username: "dora" })).status).toBe(200);
    expect((await write(accountPut, "PUT", "/api/admin/accounts/root", s, { enabled: "no" }, { username: "root" })).status).toBe(400);

    expect((await write(accountDelete, "DELETE", "/api/admin/accounts/dora", s, undefined, { username: "dora" })).status).toBe(200);
    const last = await write(accountDelete, "DELETE", "/api/admin/accounts/root", s, undefined, { username: "root" });
    expect(last.status).toBe(409);
    expect(await json(last)).toMatchObject({ code: "LAST_ENABLED_ADMIN" });
    expect((await write(accountDelete, "DELETE", "/api/admin/accounts/ghost", s, undefined, { username: "ghost" })).status).toBe(404);
  });

  it("422 for an invalid or reserved username and 409 for a duplicate", async () => {
    await seedAdmin();
    const s = await signIn();
    const invalid = await write(accountsPost, "POST", "/api/admin/accounts", s, { username: "a b" });
    expect(invalid.status).toBe(422);
    expect(await json(invalid)).toMatchObject({ field: "username" });
    expect((await write(accountsPost, "POST", "/api/admin/accounts", s, { username: "root" })).status).toBe(409);
  });

  it("disabling an account ends its sessions, so the next request is 401", async () => {
    await seedAdmin();
    const root = await signIn();
    const temp = (await json(await write(accountsPost, "POST", "/api/admin/accounts", root, { username: "dora" }))).temporaryPassword as string;
    const dora = await signIn("dora", temp);
    await write(accountPut, "PUT", "/api/admin/accounts/dora", root, { enabled: false }, { username: "dora" });
    expect((await read(statusGet, "/api/admin/status", dora)).status).toBe(200);
    expect(await json(await read(statusGet, "/api/admin/status", dora))).toMatchObject({ authenticated: false });
    expect((await read(accountsGet, "/api/admin/accounts", dora)).status).toBe(401);
  });
});

describe("config routes (Req 11.9, 12.3, 12.4)", () => {
  it("GET lists every part, the Bootstrap Settings, Retired flags and reference counts", async () => {
    await seedAdmin();
    const s = await signIn();
    const body = await json(await read(configGet, "/api/admin/config", s));
    expect(body.version).toBe(1);
    expect(body.source).toBe("DATABASE");
    expect(body.bootstrap).toEqual(testConfig.db);
    expect(Object.keys(body.config)).toEqual(expect.arrayContaining(["vehicleClasses", "callSigns", "hydration", "pour", "map"]));
    expect(body.config.derived).toBeUndefined();
    expect(Object.keys(body.references.callSigns["TD-01"])).toEqual(["total", "open"]);
    expect(body.references.vehicleClasses.DUMP_TRUCK.total).toMatchObject({ cfg_call_signs: expect.any(Number) });
    expect(Object.keys(body.references.returnReasons).length).toBe(testConfig.pour.returnReasons.length);
  });

  it("changes a setting, activates it, and returns 409 with the last actor for a stale base version", async () => {
    await seedAdmin();
    const s = await signIn();
    const ok = await write(partPut, "PUT", "/api/admin/config/hydration", s, { baseVersion: 1, value: hydration(120) }, { part: "hydration" });
    expect(ok.status).toBe(200);
    expect(await json(ok)).toEqual({ version: 2, changed: true });
    expect(services.config.get().hydration.maxConcreteAgeMin).toBe(120);

    const stale = await write(partPut, "PUT", "/api/admin/config/hydration", s, { baseVersion: 1, value: hydration(100) }, { part: "hydration" });
    expect(stale.status).toBe(409);
    expect(await json(stale)).toMatchObject({ code: "CONFLICT", currentVersion: 2, lastActor: "root" });

    const same = await json(await write(partPut, "PUT", "/api/admin/config/hydration", s, { baseVersion: 2, value: hydration(120) }, { part: "hydration" }));
    expect(same).toEqual({ version: 2, changed: false });
  });

  it("422 with the field for a validation error, 400 for a missing base version and 404 for an unknown part", async () => {
    await seedAdmin();
    const s = await signIn();
    const pour = { volumeToleranceM3: -1, siteFreeMinutes: 30, siteRatePerMinuteTTD: 1 };
    const invalid = await write(partPut, "PUT", "/api/admin/config/pour", s, { baseVersion: 1, value: pour }, { part: "pour" });
    expect(invalid.status).toBe(422);
    const errors = (await json(invalid)).errors as Array<{ part: string; field: string; message: string }>;
    expect(errors.length).toBeGreaterThan(0);
    expect(errors[0]).toMatchObject({ part: "pour", field: "pour.volumeToleranceM3" });
    expect(services.config.version()).toBe(1);

    const noBase = await write(partPut, "PUT", "/api/admin/config/hydration", s, { value: hydration(100) }, { part: "hydration" });
    expect(noBase.status).toBe(400);
    expect(await json(noBase)).toMatchObject({ field: "baseVersion" });
    expect((await write(partPut, "PUT", "/api/admin/config/nope", s, { baseVersion: 1, value: {} }, { part: "nope" })).status).toBe(404);
  });

  it("creates, updates and rejects an entity, reading the key of a create from the body", async () => {
    await seedAdmin();
    const s = await signIn();
    const value = { vehicleClass: "DUMP_TRUCK", nominalTons: 18 };
    const created = await write(partPost, "POST", "/api/admin/config/callSigns", s, { baseVersion: 1, key: "TD-09", value }, { part: "callSigns" });
    expect(created.status).toBe(200);
    expect(services.config.get().callSigns["TD-09"]).toBeDefined();
    const dup = await write(partPost, "POST", "/api/admin/config/callSigns", s, { baseVersion: 2, key: "TD-09", value }, { part: "callSigns" });
    expect(dup.status).toBe(409);
    expect(await json(dup)).toMatchObject({ code: "ALREADY_EXISTS" });
    const edit = await write(keyPut, "PUT", "/api/admin/config/callSigns/TD-09", s, { baseVersion: 2, value: { vehicleClass: "DUMP_TRUCK", nominalTons: 20 } }, { part: "callSigns", key: "TD-09" });
    expect(edit.status).toBe(200);
    const missingKey = await write(partPost, "POST", "/api/admin/config/callSigns", s, { baseVersion: 3, value }, { part: "callSigns" });
    expect(missingKey.status).toBe(400);
  });

  it("takes the Actor from the session and ignores operator, actor and user fields in the body", async () => {
    await seedAdmin();
    const s = await signIn();
    const r = await write(partPut, "PUT", "/api/admin/config/hydration", s, {
      baseVersion: 1, value: { ...hydration(110), operator: "mallory", actor: "mallory" },
      operator: "mallory", actor: "mallory", user: "mallory", actorName: "mallory",
    }, { part: "hydration" });
    expect(r.status).toBe(200);
    const audit = await json(await call(auditGet, "GET", "/api/admin/audit?part=hydration", { cookie: s.cookie }));
    expect(audit.entries).toHaveLength(1);
    expect(audit.entries[0]).toMatchObject({ actorName: "root", actorKind: "ACCOUNT", remoteAddr: "10.0.0.7" });
    expect(JSON.stringify(audit)).not.toContain("mallory");
    // A header does not name the Actor either.
    const h = await call(partPut, "PUT", "/api/admin/config/hydration", {
      cookie: s.cookie, csrf: s.csrf, params: { part: "hydration" }, headers: { "x-actor": "mallory", "x-ghostlink-actor": "mallory" },
      body: { baseVersion: 2, value: hydration(115) },
    });
    expect(h.status).toBe(200);
    const after = await json(await call(auditGet, "GET", "/api/admin/audit?part=hydration", { cookie: s.cookie }));
    expect(after.entries.map((e: { actorName: string }) => e.actorName)).toEqual(["root", "root"]);
  });
});

describe("audit route (Req 11.5, 12.5)", () => {
  it("filters, pages newest first and rejects a bad limit, date or cursor with 400", async () => {
    await seedAdmin();
    const s = await signIn();
    for (let i = 0; i < 3; i += 1) {
      await write(partPut, "PUT", "/api/admin/config/hydration", s, { baseVersion: 1 + i, value: hydration(100 + i) }, { part: "hydration" });
    }
    const page1 = await json(await call(auditGet, "GET", "/api/admin/audit?part=hydration&limit=2", { cookie: s.cookie }));
    expect(page1.entries).toHaveLength(2);
    expect(page1.entries[0].version).toBeGreaterThan(page1.entries[1].version);
    expect(page1.nextCursor).not.toBeNull();
    const page2 = await json(await call(auditGet, "GET", `/api/admin/audit?part=hydration&limit=2&cursor=${page1.nextCursor}`, { cookie: s.cookie }));
    expect(page2.entries).toHaveLength(1);
    expect(page2.nextCursor).toBeNull();

    const byActor = await json(await call(auditGet, "GET", "/api/admin/audit?actor=ROOT&entity=1", { cookie: s.cookie }));
    expect(byActor.entries.length).toBe(3);
    const none = await json(await call(auditGet, "GET", "/api/admin/audit?actor=nobody", { cookie: s.cookie }));
    expect(none.entries).toEqual([]);

    for (const q of ["limit=201", "limit=0", "limit=abc", "cursor=-1", "from=yesterday", "from=2030-01-02T00:00:00Z&to=2030-01-01T00:00:00Z"]) {
      expect((await call(auditGet, "GET", `/api/admin/audit?${q}`, { cookie: s.cookie })).status).toBe(400);
    }
  });
});

describe("MySQL unavailable (Req 12.6)", () => {
  it("status says so with 200, and every other admin route is 503", async () => {
    await seedAdmin();
    const s = await signIn();
    accounts.transaction = async () => { throw Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" }); };
    const status = await json(await call(statusGet, "GET", "/api/admin/status", { cookie: s.cookie }));
    expect(status).toEqual({ accountsExist: false, authenticated: false, databaseAvailable: false });
    const down = [
      await read(accountsGet, "/api/admin/accounts", s),
      await write(accountsPost, "POST", "/api/admin/accounts", s, { username: "bob" }),
      await call(sessionPost, "POST", "/api/admin/session", { body: { username: "root", password: PW } }),
    ];
    for (const r of down) {
      expect(r.status).toBe(503);
      expect(await json(r)).toMatchObject({ code: "DATABASE_UNAVAILABLE" });
    }
  });

  it("503 for the config routes when the configuration database is down, and for a server without a database", async () => {
    await seedAdmin();
    const s = await signIn();
    const config = services.configService!;
    config.referenceCounts = async () => { throw Object.assign(new Error("refused"), { code: "ECONNREFUSED" }); };
    config.listAudit = async () => { throw Object.assign(new Error("refused"), { code: "ECONNREFUSED" }); };
    expect((await read(configGet, "/api/admin/config", s)).status).toBe(503);
    expect((await read(auditGet, "/api/admin/audit", s)).status).toBe(503);

    services.admin = undefined;
    const noDb = await call(accountsGet, "GET", "/api/admin/accounts", { cookie: s.cookie });
    expect(noDb.status).toBe(503);
    expect(await json(await call(statusGet, "GET", "/api/admin/status"))).toMatchObject({ databaseAvailable: false });
  });
});

describe("trusted headers (server.ts)", () => {
  it("replaces client values of x-ghostlink-remote-addr and x-ghostlink-https with the socket's", () => {
    const req = {
      headers: { [REMOTE_ADDR_HEADER]: "6.6.6.6", [HTTPS_HEADER]: "1", host: HOST } as Record<string, string | string[] | undefined>,
      socket: { remoteAddress: "10.0.0.9" },
    };
    stampTrustedHeaders(req as never);
    expect(req.headers[REMOTE_ADDR_HEADER]).toBe("10.0.0.9");
    expect(req.headers[HTTPS_HEADER]).toBe("0");
    const tls = { headers: { [HTTPS_HEADER]: "0" } as Record<string, string | string[] | undefined>, socket: { remoteAddress: "10.0.0.9", encrypted: true } };
    stampTrustedHeaders(tls as never);
    expect(tls.headers[HTTPS_HEADER]).toBe("1");
  });
});

describe("flow: first account on the host, sign in, change password, create account, change a setting, read the audit", () => {
  it("records the right Actor at each step", async () => {
    await seedAdmin("root", PW); // host command: no must-change
    const root = await signIn("root", PW);
    expect((await json(await read(statusGet, "/api/admin/status", root))).mustChangePassword).toBe(false);

    expect((await write(passwordPost, "POST", "/api/admin/password", root, { currentPassword: PW, newPassword: NEW_PW })).status).toBe(200);
    const created = await json(await write(accountsPost, "POST", "/api/admin/accounts", root, { username: "dora" }));
    const dora = await signIn("dora", created.temporaryPassword);
    expect((await write(passwordPost, "POST", "/api/admin/password", dora, { currentPassword: created.temporaryPassword, newPassword: PW })).status).toBe(200);

    const change = await write(partPut, "PUT", "/api/admin/config/hydration", dora, { baseVersion: 1, value: hydration(100) }, { part: "hydration" });
    expect(change.status).toBe(200);

    const configAudit = (await json(await read(auditGet, "/api/admin/audit", root))).entries as Array<Record<string, any>>;
    expect(configAudit.map((e) => [e.part, e.action, e.actorName])).toEqual([["hydration", "UPDATE", "dora"], ["config", "SEED", "system"]]);

    // Account and sign-in entries are written by the AdminService into the same trail on MySQL (cfg_audit).
    const accountAudit = (await accounts.readAudit()).map((e) => [e.part, e.entityKey, e.actorName]);
    expect(accountAudit).toContainEqual(["ACCOUNT", "root", "host-cli:tester"]);
    expect(accountAudit).toContainEqual(["AUTH", "root", "root"]);
    expect(accountAudit).toContainEqual(["ACCOUNT", "root", "root"]); // password change
    expect(accountAudit).toContainEqual(["ACCOUNT", "dora", "root"]); // creation
    expect(accountAudit).toContainEqual(["AUTH", "dora", "dora"]);
    expect(accountAudit).toContainEqual(["ACCOUNT", "dora", "dora"]); // password change
    expect(JSON.stringify(await accounts.readAudit())).not.toContain(created.temporaryPassword);
  });
});
