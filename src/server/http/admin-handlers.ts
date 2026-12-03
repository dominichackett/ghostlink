// Admin HTTP layer (ghostlink-admin-maps Req 9.3, 9.4, 9.13, 9.15, 11.9, 12.1-12.8, 25.3, 25.6, 25.11).
// Route files stay thin and call a `handle*` function here. Every handler runs inside `withAdminRoute`, which
//  - sends `Cache-Control: no-store` on every response (Req 12.8),
//  - turns a thrown `AdminHttpError` or a service `Refusal` into the JSON error body and status of Req 12.6,
//  - maps a MySQL connection failure to 503 and anything unexpected to a generic 500 that echoes nothing.
// Nothing here logs a request body, a password or a Temporary Password. The Temporary Password is only copied into
// the response of the create and reset requests. The Actor comes from the Admin Session (`auth.actor`), and no
// handler reads an actor, operator or user name from the body, the query or a header (Req 11.9).
import type { AccountView, AdminAuth, AdminService, Refusal } from "../admin/admin-service";
import { CSRF_HEADER, buildClearedSessionCookie, buildSessionCookie, safeEqual } from "../admin/session";
import { CONFIG_PARTS, type ConfigPart } from "../config/config-changes";
import type { ChangeOutcome, ServiceChangeOp } from "../config/config-service";
import { AUDIT_PAGE_MAX, type ConfigService } from "../config/config-service";
import type { ConfigAuditRow, ReferenceCounts, ReferenceKind } from "../config/config-repo";
import { defaultIsConnectionError, isConnectionFailure } from "../ingest/radio-buffer";
import { getServices } from "../container";
import { ApiError, parseDateRange, optionalParam } from "./route-helpers";
import { HOST_HEADER, HTTPS_HEADER, REMOTE_ADDR_HEADER } from "./trusted-headers";

/** Largest request body in bytes (Req 12.6). */
export const MAX_BODY_BYTES = 64 * 1024;

const NO_STORE = "no-store";
const DB_DOWN = "The database is unavailable. Settings needs MySQL. Retry when the server has reconnected.";

export type AdminStatusCode = 400 | 401 | 403 | 404 | 409 | 422 | 429 | 500 | 503;

/** A refused admin request. `body` is merged into the JSON error body. */
export class AdminHttpError extends Error {
  constructor(
    readonly status: AdminStatusCode,
    message: string,
    readonly code?: string,
    readonly body: Record<string, unknown> = {},
    readonly headers: Record<string, string> = {},
  ) {
    super(message);
    this.name = "AdminHttpError";
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Responses
// ---------------------------------------------------------------------------------------------------------------------

function jsonResponse(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return Response.json(body, { status, headers: { "Cache-Control": NO_STORE, ...headers } });
}

function errorResponse(e: AdminHttpError): Response {
  return jsonResponse(e.status, { error: e.message, ...(e.code ? { code: e.code } : {}), ...e.body }, e.headers);
}

/** Maps a service refusal to its HTTP error (Req 9.2, 9.17, 12.6). */
export function refusalError(r: Refusal): AdminHttpError {
  const body: Record<string, unknown> = {};
  if (r.field) body.field = r.field;
  if (r.rule) body.rule = r.rule;
  if (r.lockedUntil) body.lockedUntil = r.lockedUntil.toISOString();
  const headers: Record<string, string> = {};
  if (r.status === 429 && r.retryAfterSeconds !== undefined) headers["Retry-After"] = String(Math.max(1, Math.ceil(r.retryAfterSeconds)));
  return new AdminHttpError(r.status, r.message, r.code, body, headers);
}

function toResponse(err: unknown): Response {
  if (err instanceof AdminHttpError) return errorResponse(err);
  if (err instanceof ApiError) {
    return jsonResponse(err.status, { error: err.message, ...(err.field ? { field: err.field } : {}) });
  }
  if (defaultIsConnectionError(err) || isConnectionFailure(err)) return jsonResponse(503, { error: DB_DOWN, code: "DATABASE_UNAVAILABLE" });
  // Unexpected failure: a fixed message, nothing from the request or the error is echoed.
  return jsonResponse(500, { error: "The request failed on the server. Retry, then check the server log." });
}

type Handler<Ctx> = (request: Request, ctx: Ctx) => Response | Promise<Response>;

/** Wraps an admin handler: error mapping and `Cache-Control: no-store` on every response (Req 12.6, 12.8). */
export function withAdminRoute<Ctx = unknown>(handler: Handler<Ctx>): Handler<Ctx> {
  return async (request, ctx) => {
    let response: Response;
    try {
      response = await handler(request, ctx);
    } catch (err) {
      response = toResponse(err);
    }
    response.headers.set("Cache-Control", NO_STORE);
    return response;
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Request facts and guards
// ---------------------------------------------------------------------------------------------------------------------

/** The remote address `server.ts` set from the socket, or null. A client cannot supply it (server.ts deletes it). */
export function remoteAddrOf(request: Request): string | null {
  const v = request.headers.get(REMOTE_ADDR_HEADER);
  return v && v.length > 0 ? v : null;
}

/** True when `server.ts` saw a TLS socket (Req 9.4). */
export function isHttps(request: Request): boolean {
  return request.headers.get(HTTPS_HEADER) === "1";
}

const csrfRefused = (): AdminHttpError =>
  new AdminHttpError(403, "The request failed the cross-site check. Reload Settings and try again.", "CSRF");

/**
 * The request must come from this same origin: an `Origin` header whose scheme and host equal the `Host` header the
 * request arrived on. The host is not fixed to localhost, so an administrator on another LAN PC passes (Req 9.15).
 */
export function requireSameOrigin(request: Request): void {
  const origin = request.headers.get("origin");
  if (!origin) throw csrfRefused();
  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    throw csrfRefused();
  }
  // Behind a trusted proxy `server.ts` stamps the host the browser used (proxy-origin-check Req 2.2).
  const host = (request.headers.get(HOST_HEADER) ?? request.headers.get("host") ?? new URL(request.url).host).toLowerCase();
  const scheme = isHttps(request) ? "https:" : "http:";
  if (parsed.protocol !== scheme || parsed.host.toLowerCase() !== host) throw csrfRefused();
}

/** State-changing requests need the same origin and the CSRF Token of the session in `X-GhostLink-CSRF` (Req 9.15). */
export function requireCsrf(request: Request, auth: Pick<AdminAuth, "csrfToken">): void {
  requireSameOrigin(request);
  const supplied = request.headers.get(CSRF_HEADER);
  if (!supplied || !safeEqual(auth.csrfToken, supplied)) throw csrfRefused();
}

/** Defence in depth: only status, sign-out and the password change may serve a session that must change its password (Req 25.11). */
export function requirePasswordChanged(auth: Pick<AdminAuth, "mustChangePassword">): void {
  if (auth.mustChangePassword) {
    throw new AdminHttpError(
      403, "The password must be changed before anything else. Change the password, then try again.", "PASSWORD_CHANGE_REQUIRED",
    );
  }
}

/** The AdminService, or 503 when the server runs without a database (Req 12.6). */
export function adminService(): AdminService {
  const admin = getServices().admin;
  if (!admin) throw new AdminHttpError(503, DB_DOWN, "DATABASE_UNAVAILABLE");
  return admin;
}

function configService(): ConfigService {
  const svc = getServices().configService;
  if (!svc) throw new AdminHttpError(503, DB_DOWN, "DATABASE_UNAVAILABLE");
  return svc;
}

export interface GuardOptions {
  /** True for POST, PUT and DELETE: adds the CSRF check (Req 9.15). GET needs a session only. */
  write: boolean;
  /** Only status, sign-out and the password change set this (Req 25.11). */
  allowPasswordChangeRequired?: boolean;
}

/** `requireSession`: a valid Admin Session or 401 (Req 9.13), then the password-change and CSRF checks. */
export async function requireSession(request: Request, opts: GuardOptions): Promise<{ auth: AdminAuth; admin: AdminService }> {
  const admin = adminService();
  const auth = await admin.authenticate(request.headers.get("cookie"), {
    remoteAddr: remoteAddrOf(request),
    allowPasswordChangeRequired: opts.allowPasswordChangeRequired === true,
  });
  if (!auth.ok) throw refusalError(auth);
  if (!opts.allowPasswordChangeRequired) requirePasswordChanged(auth);
  if (opts.write) requireCsrf(request, auth);
  return { auth, admin };
}

// ---------------------------------------------------------------------------------------------------------------------
// Body
// ---------------------------------------------------------------------------------------------------------------------

const bad = (message: string, field = "body"): AdminHttpError => new AdminHttpError(400, message, "BAD_REQUEST", { field });

/** Reads a JSON object body of at most 64 KB. Larger, malformed or non-object bodies are 400 (Req 12.6). */
export async function readAdminBody(request: Request): Promise<Record<string, unknown>> {
  const tooBig = () => bad("Request body is larger than 64 KB. Send a smaller body.");
  const declared = request.headers.get("content-length");
  if (declared !== null && Number(declared) > MAX_BODY_BYTES) throw tooBig();
  const reader = request.body?.getReader();
  if (!reader) throw bad("Request body is missing. Send a JSON object.");
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BODY_BYTES) {
      void reader.cancel().catch(() => undefined);
      throw tooBig();
    }
    chunks.push(value);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)));
  } catch {
    throw bad("Request body is not valid JSON. Send a JSON object.");
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw bad("Request body is not a JSON object. Send a JSON object.");
  }
  return parsed as Record<string, unknown>;
}

function requireString(body: Record<string, unknown>, field: string): string {
  const v = body[field];
  if (typeof v !== "string") throw bad(`Field ${field} is missing or not text. Send ${field} as a string.`, field);
  return v;
}

// ---------------------------------------------------------------------------------------------------------------------
// Views
// ---------------------------------------------------------------------------------------------------------------------

/** Account as the API shows it: no id, no hash, dates as ISO strings (design: `AccountView`). */
function accountBody(a: AccountView) {
  return {
    username: a.username,
    enabled: a.enabled,
    mustChangePassword: a.mustChangePassword,
    ...(a.lockedUntil ? { lockedUntil: a.lockedUntil.toISOString() } : {}),
    ...(a.lastSignInAt ? { lastSignInAt: a.lastSignInAt.toISOString() } : {}),
    createdBy: a.createdBy,
  };
}

function auditBody(r: ConfigAuditRow) {
  return {
    id: r.id, version: r.version, part: r.part, entityKey: r.entityKey, action: r.action,
    actorKind: r.actorKind, actorName: r.actorName, at: r.at.toISOString(),
    oldValue: r.oldValue ?? null, newValue: r.newValue ?? null, remoteAddr: r.remoteAddr ?? null,
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Auth handlers (Req 9.1, 9.3, 9.4, 9.9, 12.1, 12.2, 25.12)
// ---------------------------------------------------------------------------------------------------------------------

/** `GET /api/admin/status`. Needs no session. MySQL being down is a 200 with `databaseAvailable: false` (Req 10.11, 12.1). */
export async function handleStatus(request: Request): Promise<Response> {
  const admin = getServices().admin;
  if (!admin) return jsonResponse(200, { accountsExist: false, authenticated: false, databaseAvailable: false });
  try {
    const s = await admin.status(request.headers.get("cookie"), { remoteAddr: remoteAddrOf(request) });
    return jsonResponse(200, { ...s, databaseAvailable: true });
  } catch (err) {
    if (defaultIsConnectionError(err) || isConnectionFailure(err)) {
      return jsonResponse(200, { accountsExist: false, authenticated: false, databaseAvailable: false });
    }
    throw err;
  }
}

/** `POST /api/admin/session`: sign in. No session exists yet, so only the origin is checked. */
export async function handleSignIn(request: Request): Promise<Response> {
  requireSameOrigin(request);
  const admin = adminService();
  const body = await readAdminBody(request);
  const username = requireString(body, "username");
  const password = requireString(body, "password");
  const result = await admin.signIn(username, password, { remoteAddr: remoteAddrOf(request) });
  if (!result.ok) throw refusalError(result);
  const response = jsonResponse(200, {
    username: result.username, mustChangePassword: result.mustChangePassword, csrfToken: result.csrfToken,
  });
  response.headers.append("Set-Cookie", buildSessionCookie(result.token, isHttps(request)));
  return response;
}

/** `DELETE /api/admin/session`: sign out. Allowed while a password change is required (Req 25.11). */
export async function handleSignOut(request: Request): Promise<Response> {
  const { admin } = await requireSession(request, { write: true, allowPasswordChangeRequired: true });
  await admin.signOut(request.headers.get("cookie"), { remoteAddr: remoteAddrOf(request) });
  const response = jsonResponse(200, { signedOut: true });
  response.headers.append("Set-Cookie", buildClearedSessionCookie(isHttps(request)));
  return response;
}

/** `POST /api/admin/password`: change the own password. Allowed while a password change is required (Req 25.11). */
export async function handlePasswordChange(request: Request): Promise<Response> {
  const { auth, admin } = await requireSession(request, { write: true, allowPasswordChangeRequired: true });
  const body = await readAdminBody(request);
  const result = await admin.changeOwnPassword(auth, requireString(body, "currentPassword"), requireString(body, "newPassword"));
  if (!result.ok) throw refusalError(result);
  return jsonResponse(200, { changed: true });
}

// ---------------------------------------------------------------------------------------------------------------------
// Account handlers (Req 25.1, 25.3, 25.5-25.8)
// ---------------------------------------------------------------------------------------------------------------------

export async function handleListAccounts(request: Request): Promise<Response> {
  const { admin } = await requireSession(request, { write: false });
  return jsonResponse(200, { accounts: (await admin.listAccounts()).map(accountBody) });
}

/** The Temporary Password leaves only here and in `handleResetPassword` (Req 25.3, 25.6). */
export async function handleCreateAccount(request: Request): Promise<Response> {
  const { auth, admin } = await requireSession(request, { write: true });
  const body = await readAdminBody(request);
  const result = await admin.createAccount(auth.actor, requireString(body, "username"));
  if (!result.ok) throw refusalError(result);
  return jsonResponse(201, { account: accountBody(result.account), temporaryPassword: result.temporaryPassword });
}

export async function handleSetEnabled(request: Request, username: string): Promise<Response> {
  const { auth, admin } = await requireSession(request, { write: true });
  const body = await readAdminBody(request);
  if (typeof body.enabled !== "boolean") throw bad("Field enabled is missing or not true or false. Send enabled as a boolean.", "enabled");
  const result = await admin.setEnabled(auth.actor, username, body.enabled);
  if (!result.ok) throw refusalError(result);
  return jsonResponse(200, { account: accountBody(result.account) });
}

export async function handleDeleteAccount(request: Request, username: string): Promise<Response> {
  const { auth, admin } = await requireSession(request, { write: true });
  const result = await admin.deleteAccount(auth.actor, username);
  if (!result.ok) throw refusalError(result);
  return jsonResponse(200, { deleted: true });
}

export async function handleResetPassword(request: Request, username: string): Promise<Response> {
  const { auth, admin } = await requireSession(request, { write: true });
  const result = await admin.resetPassword(auth.actor, username);
  if (!result.ok) throw refusalError(result);
  return jsonResponse(200, { account: accountBody(result.account), temporaryPassword: result.temporaryPassword });
}

// ---------------------------------------------------------------------------------------------------------------------
// Config handlers (Req 11.9, 12.3, 12.4)
// ---------------------------------------------------------------------------------------------------------------------

/** `GET /api/admin/config`: every part, Bootstrap Settings, Retired flags and reference counts (Req 12.3). */
export async function handleConfigView(request: Request): Promise<Response> {
  await requireSession(request, { write: false });
  const svc = configService();
  const services = getServices();
  const { derived: _derived, ...config } = services.config.get();

  const items: Array<{ group: "callSigns" | "vehicleClasses" | "returnReasons"; key: string; kind: ReferenceKind; slot: string }> = [];
  for (const key of Object.keys(config.callSigns)) {
    items.push({ group: "callSigns", key, kind: "CALL_SIGN", slot: "total" }, { group: "callSigns", key, kind: "CALL_SIGN_OPEN", slot: "open" });
  }
  for (const key of Object.keys(config.vehicleClasses)) items.push({ group: "vehicleClasses", key, kind: "VEHICLE_CLASS", slot: "total" });
  for (const r of config.pour.returnReasons) items.push({ group: "returnReasons", key: String(r.code), kind: "RETURN_REASON", slot: "total" });
  const counts = await svc.referenceCounts(items);

  const references: Record<string, Record<string, Record<string, ReferenceCounts>>> = { callSigns: {}, vehicleClasses: {}, returnReasons: {} };
  items.forEach((item, i) => {
    const group = references[item.group]!;
    (group[item.key] ??= {})[item.slot] = counts[i]!;
  });
  return jsonResponse(200, {
    version: services.config.version(),
    source: services.config.source() ?? null,
    bootstrap: config.db,
    config,
    references,
  });
}

export interface ConfigRouteTarget {
  part: string;
  /** Entity key from the path. Absent on `/config/{part}`. */
  key?: string;
  action: "create" | "update" | "delete" | "retire" | "restore";
}

function changeError(o: Extract<ChangeOutcome, { ok: false }>): AdminHttpError {
  const status = o.status;
  switch (o.kind) {
    case "CONFLICT":
      return new AdminHttpError(409, o.message, "CONFLICT", { currentVersion: o.currentVersion, lastActor: o.lastActor, lastAt: o.lastAt });
    case "INVALID":
      return new AdminHttpError(422, o.message, "INVALID", { errors: o.errors });
    case "REFERENCE":
      return new AdminHttpError(status, o.message, o.code, o.counts ? { counts: o.counts } : {});
    case "CONFIRM_REQUIRED":
      return new AdminHttpError(409, o.message, "CONFIRM_REQUIRED", { confirmRequired: true });
    case "CHANGE_ERROR":
      return new AdminHttpError(status, o.message, o.code);
    case "BAD_REQUEST":
      return new AdminHttpError(400, o.message, "BAD_REQUEST", { field: "baseVersion" });
    default:
      return new AdminHttpError(503, o.message, o.kind);
  }
}

/**
 * Applies one configuration change. The body carries `baseVersion`, `value`, `confirmed`, and for a create the `key`;
 * every other field, including any `actor` or `operator`, is ignored. The Actor is the session's (Req 11.9).
 */
export async function handleConfigChange(request: Request, target: ConfigRouteTarget): Promise<Response> {
  const { auth } = await requireSession(request, { write: true });
  const svc = configService();
  const body = await readAdminBody(request);
  if (!(CONFIG_PARTS as readonly string[]).includes(target.part)) {
    throw new AdminHttpError(404, `Configuration part ${target.part} does not exist. Use a part listed by GET /api/admin/config.`, "UNKNOWN_PART");
  }
  const baseVersion = body.baseVersion;
  if (typeof baseVersion !== "number" || !Number.isInteger(baseVersion) || baseVersion < 0) {
    throw bad("Field baseVersion is missing or not a whole number. Send the configuration version you loaded.", "baseVersion");
  }
  let key = target.key;
  if (key === undefined) {
    // `/config/{part}`: create takes the key from the body, a singleton update has no key.
    key = target.action === "create" ? requireString(body, "key") : "1";
  }
  const part = target.part as ConfigPart;
  const op: ServiceChangeOp = target.action === "create" || target.action === "update"
    ? { part, action: target.action, key, value: body.value }
    : { part, action: target.action, key };
  if (body.confirmed === true) op.confirmed = true;
  const outcome = await svc.change(op, auth.actor, baseVersion);
  if (!outcome.ok) throw changeError(outcome);
  return jsonResponse(200, { version: outcome.version, changed: outcome.changed });
}

// ---------------------------------------------------------------------------------------------------------------------
// Audit (Req 11.5, 12.5)
// ---------------------------------------------------------------------------------------------------------------------

function positiveInt(raw: string | undefined, field: string, max: number): number | undefined {
  if (raw === undefined) return undefined;
  if (!/^\d{1,15}$/.test(raw) || Number(raw) < 1 || Number(raw) > max) {
    throw bad(`Query parameter ${field} is not a whole number from 1 to ${max}. Send an integer in that range.`, field);
  }
  return Number(raw);
}

/** `GET /api/admin/audit`: filters part, entity, actor, from, to, cursor; pages of at most 200 entries. */
export async function handleAudit(request: Request): Promise<Response> {
  await requireSession(request, { write: false });
  const svc = configService();
  const params = new URL(request.url).searchParams;
  const range = parseDateRange(params);
  const part = optionalParam(params, "part");
  const entity = optionalParam(params, "entity");
  const actor = optionalParam(params, "actor");
  const cursor = positiveInt(optionalParam(params, "cursor"), "cursor", Number.MAX_SAFE_INTEGER);
  const limit = positiveInt(optionalParam(params, "limit"), "limit", AUDIT_PAGE_MAX);
  const page = await svc.listAudit({
    ...(part ? { part } : {}), ...(entity ? { entity } : {}), ...(actor ? { actor } : {}),
    ...range, ...(cursor ? { cursor } : {}), ...(limit ? { limit } : {}),
  });
  return jsonResponse(200, { entries: page.entries.map(auditBody), nextCursor: page.nextCursor });
}
