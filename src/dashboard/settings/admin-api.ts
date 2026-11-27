// Typed client of the Admin API `/api/admin/*` (ghostlink-admin-maps Req 9.14, 9.15, 10.6, 10.7, 12.1-12.6, design "admin-api.ts").
// It sends `X-GhostLink-CSRF` with the token of `GET /api/admin/status` or the sign-in response, which it keeps in memory
// only (never in storage, a cookie or the URL), and the configuration `baseVersion` of every change. It never throws: a
// failure of any kind comes back as an `AdminError` whose `message` is ready to show, from `adminMessages` in
// `src/copy/terms.ts` or from the server's own message where that names the field and the rule.
import { formatClockWithZone } from "../../copy/format";
import { adminMessages } from "../../copy/terms";

/** Same value as `CSRF_HEADER` of `src/server/admin/session.ts`. `tests/dashboard/admin-api.test.ts` compares them. */
export const CSRF_HEADER = "X-GhostLink-CSRF";

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface AdminStatus {
  accountsExist: boolean;
  authenticated: boolean;
  /** False while MySQL is unavailable (Req 10.11). */
  databaseAvailable: boolean;
  username?: string;
  mustChangePassword?: boolean;
}

export interface SignInResult {
  username: string;
  mustChangePassword: boolean;
}

export type ConfigSource = "DATABASE" | "SNAPSHOT" | "SEED_FILE";

/** Rows counted per table or counter, for example `{ frames: 12, tickets: 0 }` (Req 5.10, 5.12). */
export type ReferenceCountMap = Record<string, number>;

/**
 * `GET /api/admin/config`. `config` is the active `SystemConfig` without its derived values. `references` is
 * `group -> key -> slot -> counts`: group `callSigns`, `vehicleClasses` or `returnReasons`, slot `total` (rows that refer to
 * the key) and, for call signs, `open` (open tickets, active hydration timers, open loads).
 */
export interface ConfigView {
  version: number;
  source: ConfigSource | null;
  bootstrap: unknown;
  config: Record<string, unknown>;
  references: Record<string, Record<string, Record<string, ReferenceCountMap>>>;
}

export interface AccountRow {
  username: string;
  enabled: boolean;
  mustChangePassword: boolean;
  lockedUntil?: string;
  lastSignInAt?: string;
  createdBy: string;
}

export interface AuditEntry {
  id: number;
  version: number;
  part: string;
  entityKey: string;
  action: string;
  actorKind: string;
  actorName: string;
  at: string;
  oldValue: unknown;
  newValue: unknown;
  remoteAddr: string | null;
}

export interface AuditFilter {
  part?: string;
  entity?: string;
  actor?: string;
  from?: string;
  to?: string;
  cursor?: number;
  limit?: number;
}

export interface ConfigChangeRequest {
  part: string;
  action: "create" | "update" | "delete" | "retire" | "restore";
  /** Entity key. Absent for a singleton update. */
  key?: string;
  value?: unknown;
  /** The Configuration Version the form was loaded from (Req 4.5). */
  baseVersion: number;
  /** Sent after the administrator confirmed a `CONFIRM_REQUIRED` answer (Req 5.10). */
  confirmed?: boolean;
}

/** One validation message of a 422 answer: the part, the entity and the field it names (Req 10.6). */
export interface FieldMessage {
  part: string;
  entity?: string;
  field: string;
  message: string;
}

export type AdminErrorKind =
  | "network" | "signin" | "session" | "csrf" | "password-change-required" | "locked" | "conflict" | "confirm"
  | "invalid" | "database" | "server" | "other";

export interface AdminError {
  /** HTTP status, or 0 when no response arrived. */
  status: number;
  kind: AdminErrorKind;
  /** The server's error code, for example `LAST_ENABLED_ADMIN`. */
  code?: string;
  message: string;
  /** The form field a 422 of an account request names (`username`, `password`, `newPassword`). */
  field?: string;
  rule?: string;
  /** 422 of a configuration change: one message per field. */
  errors?: FieldMessage[];
  /** 429: UTC ms at which signing in is possible again. */
  lockedUntilMs?: number;
  /** 409 version conflict: who changed the configuration, and when. */
  conflict?: { currentVersion: number; lastActor: string | null; lastAt: string | null };
  /** Reference counts of a refused change (Req 5.10, 6.5). */
  counts?: unknown;
}

export type ApiResult<T> = { ok: true; data: T } | { ok: false; error: AdminError };

export interface AdminApiOptions {
  fetch?: FetchLike;
  /** UTC ms. Used for the lockout end time of a `Retry-After` header. */
  now?: () => number;
}

/** Where a request came from. Only the sign-in request turns every 401 into the one generic message (Req 9.2). */
type Purpose = "signin" | "other";

type Json = Record<string, unknown>;

const isObj = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === "string" && v !== "" ? v : undefined);

/** Local time of an ISO instant for a message, or null when it is not a date. */
function timeOf(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? formatClockWithZone(ms) : null;
}

/**
 * The `AdminError` for a response that is not a success. Pure: the status, the parsed body, the `Retry-After` header
 * and the clock decide the message (Req 8.19, 9.2, 9.13, 9.15, 9.17, 12.6).
 */
export function describeFailure(
  status: number, body: unknown, retryAfter: string | null, purpose: Purpose, nowMs: number,
): AdminError {
  const b: Json = isObj(body) ? body : {};
  const serverMessage = str(b.error);
  const code = str(b.code);
  const base = { status, ...(code ? { code } : {}) };

  if (status === 401) {
    return purpose === "signin"
      ? { ...base, kind: "signin", message: adminMessages.signInFailed }
      : { ...base, kind: "session", message: adminMessages.sessionEnded };
  }
  if (status === 429) {
    const iso = str(b.lockedUntil);
    const seconds = retryAfter !== null && /^\d+$/.test(retryAfter.trim()) ? Number(retryAfter) : undefined;
    const ms = iso && Number.isFinite(Date.parse(iso)) ? Date.parse(iso) : seconds !== undefined ? nowMs + seconds * 1000 : undefined;
    return ms === undefined
      ? { ...base, kind: "locked", message: adminMessages.lockedNoTime }
      : { ...base, kind: "locked", lockedUntilMs: ms, message: adminMessages.locked(formatClockWithZone(ms)) };
  }
  if (status === 403) {
    if (code === "PASSWORD_CHANGE_REQUIRED") return { ...base, kind: "password-change-required", message: adminMessages.passwordChangeRequired };
    if (code === "CSRF") return { ...base, kind: "csrf", message: adminMessages.csrf };
    return { ...base, kind: "other", message: serverMessage ?? adminMessages.forbidden, ...(b.field ? { field: String(b.field) } : {}) };
  }
  if (status === 503) return { ...base, kind: "database", message: adminMessages.databaseUnavailable };
  if (status === 409) {
    if (code === "CONFLICT") {
      const conflict = {
        currentVersion: typeof b.currentVersion === "number" ? b.currentVersion : 0,
        lastActor: str(b.lastActor) ?? null,
        lastAt: str(b.lastAt) ?? null,
      };
      return { ...base, kind: "conflict", conflict, message: adminMessages.versionConflict(conflict.lastActor, timeOf(conflict.lastAt)) };
    }
    if (code === "CONFIRM_REQUIRED") return { ...base, kind: "confirm", message: serverMessage ?? adminMessages.conflict };
    return { ...base, kind: "other", message: serverMessage ?? adminMessages.conflict, ...(b.counts !== undefined ? { counts: b.counts } : {}) };
  }
  if (status === 422) {
    const errors = Array.isArray(b.errors)
      ? b.errors.filter(isObj).map((e): FieldMessage => ({
        part: String(e.part ?? ""), ...(e.entity !== undefined ? { entity: String(e.entity) } : {}),
        field: String(e.field ?? ""), message: String(e.message ?? ""),
      }))
      : undefined;
    return {
      ...base, kind: "invalid", message: serverMessage ?? adminMessages.invalid,
      ...(str(b.field) ? { field: String(b.field) } : {}), ...(str(b.rule) ? { rule: String(b.rule) } : {}),
      ...(errors ? { errors } : {}), ...(b.counts !== undefined ? { counts: b.counts } : {}),
    };
  }
  if (status === 404) return { ...base, kind: "other", message: serverMessage ?? adminMessages.notFound };
  if (status === 400) return { ...base, kind: "other", message: serverMessage ?? adminMessages.badRequest, ...(str(b.field) ? { field: String(b.field) } : {}) };
  if (status >= 500) return { ...base, kind: "server", message: adminMessages.server };
  return { ...base, kind: "other", message: serverMessage ?? adminMessages.server };
}

/** The error of a request that got no response (server down, network cut). */
export function networkFailure(): AdminError {
  return { status: 0, kind: "network", message: adminMessages.network };
}

export class AdminApi {
  private readonly doFetch: FetchLike;
  private readonly now: () => number;
  private csrf: string | null = null;

  constructor(opts: AdminApiOptions = {}) {
    this.doFetch = opts.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.now = opts.now ?? Date.now;
  }

  /** The CSRF Token held in memory, or null before sign-in. */
  get csrfToken(): string | null {
    return this.csrf;
  }

  private async request<T>(
    method: "GET" | "POST" | "PUT" | "DELETE", path: string, body: unknown, purpose: Purpose,
    pick: (json: Json) => T,
  ): Promise<ApiResult<T>> {
    const headers: Record<string, string> = { Accept: "application/json" };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (this.csrf) headers[CSRF_HEADER] = this.csrf;
    let res: Response;
    try {
      res = await this.doFetch(`/api/admin/${path}`, {
        method, headers, credentials: "same-origin", cache: "no-store",
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
    } catch {
      return { ok: false, error: networkFailure() };
    }
    let json: unknown = null;
    try {
      json = await res.json();
    } catch {
      json = null;
    }
    if (!res.ok) {
      const error = describeFailure(res.status, json, res.headers.get("Retry-After"), purpose, this.now());
      // A 401 means the session is gone, so the token is no good any more.
      if (res.status === 401) this.csrf = null;
      return { ok: false, error };
    }
    return { ok: true, data: pick(isObj(json) ? json : {}) };
  }

  /** `GET /api/admin/status`. Remembers the CSRF Token when a session exists (Req 9.14). */
  async status(): Promise<ApiResult<AdminStatus>> {
    const r = await this.request("GET", "status", undefined, "other", (j): AdminStatus & { csrfToken?: string } => ({
      accountsExist: j.accountsExist === true,
      authenticated: j.authenticated === true,
      databaseAvailable: j.databaseAvailable !== false,
      ...(str(j.username) ? { username: String(j.username) } : {}),
      ...(typeof j.mustChangePassword === "boolean" ? { mustChangePassword: j.mustChangePassword } : {}),
      ...(str(j.csrfToken) ? { csrfToken: String(j.csrfToken) } : {}),
    }));
    if (!r.ok) return r;
    const { csrfToken, ...status } = r.data as AdminStatus & { csrfToken?: string };
    this.csrf = status.authenticated && csrfToken ? csrfToken : null;
    return { ok: true, data: status };
  }

  /** `POST /api/admin/session`. Every 401 gives the one generic message (Req 9.2). */
  async signIn(username: string, password: string): Promise<ApiResult<SignInResult>> {
    const r = await this.request("POST", "session", { username, password }, "signin", (j) => ({
      username: String(j.username ?? username), mustChangePassword: j.mustChangePassword === true, csrfToken: str(j.csrfToken) ?? null,
    }));
    if (!r.ok) return r;
    this.csrf = r.data.csrfToken;
    return { ok: true, data: { username: r.data.username, mustChangePassword: r.data.mustChangePassword } };
  }

  /** `DELETE /api/admin/session`. The token is dropped whatever the answer (the page returns to the sign-in form). */
  async signOut(): Promise<ApiResult<true>> {
    const r = await this.request("DELETE", "session", undefined, "other", () => true as const);
    this.csrf = null;
    return r;
  }

  /** `POST /api/admin/password` (Req 25.12). */
  changePassword(currentPassword: string, newPassword: string): Promise<ApiResult<true>> {
    return this.request("POST", "password", { currentPassword, newPassword }, "other", () => true as const);
  }

  /** `GET /api/admin/config`. */
  config(): Promise<ApiResult<ConfigView>> {
    return this.request("GET", "config", undefined, "other", (j): ConfigView => ({
      version: typeof j.version === "number" ? j.version : 0,
      source: j.source === "DATABASE" || j.source === "SNAPSHOT" || j.source === "SEED_FILE" ? j.source : null,
      bootstrap: j.bootstrap,
      config: isObj(j.config) ? j.config : {},
      references: (isObj(j.references) ? j.references : {}) as ConfigView["references"],
    }));
  }

  /**
   * One configuration change with `baseVersion` (Req 4.5, 12.4). A create is `POST /config/{part}` with the key in the `key`
   * body field. A singleton update is `PUT /config/{part}`. The actor is never sent: the server takes it from the session.
   */
  change(req: ConfigChangeRequest): Promise<ApiResult<{ version: number; changed: boolean }>> {
    const part = encodeURIComponent(req.part);
    const key = req.key === undefined ? undefined : encodeURIComponent(req.key);
    const body = {
      baseVersion: req.baseVersion,
      ...(req.value !== undefined ? { value: req.value } : {}),
      ...(req.confirmed === true ? { confirmed: true } : {}),
      ...(req.action === "create" && req.key !== undefined ? { key: req.key } : {}),
    };
    let method: "POST" | "PUT" | "DELETE";
    let path: string;
    switch (req.action) {
      case "create": method = "POST"; path = `config/${part}`; break;
      case "update": method = "PUT"; path = key === undefined ? `config/${part}` : `config/${part}/${key}`; break;
      case "delete": method = "DELETE"; path = `config/${part}/${key ?? ""}`; break;
      case "retire": method = "POST"; path = `config/${part}/${key ?? ""}/retire`; break;
      case "restore": method = "POST"; path = `config/${part}/${key ?? ""}/restore`; break;
    }
    return this.request(method, path, body, "other", (j) => ({
      version: typeof j.version === "number" ? j.version : 0, changed: j.changed === true,
    }));
  }

  /** `GET /api/admin/audit`, newest first (Req 11.5). */
  audit(filter: AuditFilter = {}): Promise<ApiResult<{ entries: AuditEntry[]; nextCursor: number | null }>> {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(filter)) if (v !== undefined && v !== "") q.set(k, String(v));
    const qs = q.toString();
    return this.request("GET", `audit${qs ? `?${qs}` : ""}`, undefined, "other", (j) => ({
      entries: Array.isArray(j.entries) ? (j.entries as AuditEntry[]) : [],
      nextCursor: typeof j.nextCursor === "number" ? j.nextCursor : null,
    }));
  }

  /** `GET /api/admin/accounts` (Req 25.1). */
  listAccounts(): Promise<ApiResult<AccountRow[]>> {
    return this.request("GET", "accounts", undefined, "other", (j) => (Array.isArray(j.accounts) ? (j.accounts as AccountRow[]) : []));
  }

  /** `POST /api/admin/accounts`. The Temporary Password is in the answer once (Req 25.3). */
  createAccount(username: string): Promise<ApiResult<{ account: AccountRow; temporaryPassword: string }>> {
    return this.request("POST", "accounts", { username }, "other", (j) => ({
      account: j.account as AccountRow, temporaryPassword: String(j.temporaryPassword ?? ""),
    }));
  }

  /** `PUT /api/admin/accounts/{username}` (Req 25.5). */
  setEnabled(username: string, enabled: boolean): Promise<ApiResult<AccountRow>> {
    return this.request("PUT", `accounts/${encodeURIComponent(username)}`, { enabled }, "other", (j) => j.account as AccountRow);
  }

  /** `DELETE /api/admin/accounts/{username}` (Req 25.7). */
  deleteAccount(username: string): Promise<ApiResult<true>> {
    return this.request("DELETE", `accounts/${encodeURIComponent(username)}`, undefined, "other", () => true as const);
  }

  /** `POST /api/admin/accounts/{username}/reset-password`. The Temporary Password is in the answer once (Req 25.6). */
  resetPassword(username: string): Promise<ApiResult<{ account: AccountRow; temporaryPassword: string }>> {
    return this.request("POST", `accounts/${encodeURIComponent(username)}/reset-password`, undefined, "other", (j) => ({
      account: j.account as AccountRow, temporaryPassword: String(j.temporaryPassword ?? ""),
    }));
  }
}
