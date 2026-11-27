import { expect, type Page, type Route, type TestInfo } from "@playwright/test";
import { blockExternalRequests, themeFor } from "./index";
import { validateConfig, type SystemConfig } from "../../../config/config-schema";
import { applyChange, ChangeError, type ChangeOp, type ConfigPart } from "../../../src/server/config/config-changes";
import { testConfig } from "../../fixtures/test-config";
import { FIXED_TIME } from "./dashboard";

// Stub of the Admin API `/api/admin/*` for the Settings Area specs (ghostlink-admin-maps tasks 17.10, 33.4). The e2e server
// runs with no MySQL (`BLANK_DB_ENV` in playwright.env.ts), so it can neither sign anyone in nor hold a configuration. The
// stub answers every Admin API route from memory, in the shapes of `src/server/http/admin-handlers.ts`, and uses the real
// `applyChange` and `validateConfig` for configuration changes, so a 422 names the same fields as the server does. It checks
// the CSRF header and the `baseVersion` as the server does, and records every request so a spec can assert what was sent.

export const CORRECT_PASSWORD = "correct-horse-battery-staple";
export const TEMP_PASSWORD = "temp-password-1";
export const CSRF_TOKEN = "csrf-token-e2e";
export const TEMP_PASSWORDS = ["Tq7Xk2mVbN9pRz4W", "Hs3Wd8cLfY6aGj5N", "Mp4Zr9vKtB2xQe7C"] as const;
const SIGN_IN_FAILED = "No account matches that name and password. The account may be disabled."; // never shown: the client shows one generic text

export interface StubAccount {
  username: string;
  enabled: boolean;
  mustChangePassword: boolean;
  lockedUntil?: string;
  lastSignInAt?: string;
  createdBy: string;
}

export interface StubAudit {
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

export interface RecordedRequest {
  method: string;
  /** Path after `/api/admin/`, without the query. */
  path: string;
  query: Record<string, string>;
  body: Record<string, unknown> | null;
  csrf: string | null;
}

export interface StubReply {
  status: number;
  body: unknown;
  headers?: Record<string, string>;
}

export type SessionState = "signed-out" | "signed-in" | "must-change";

export interface AdminStubOptions {
  session?: SessionState;
  accountsExist?: boolean;
  databaseAvailable?: boolean;
  source?: "DATABASE" | "SNAPSHOT" | "SEED_FILE";
  username?: string;
  version?: number;
  /** Number of generated audit entries (newest first by id). Default 12. */
  auditCount?: number;
  accounts?: StubAccount[];
  /** Reference counts per call sign, as `GET /api/admin/config` reports them. */
  refs?: Record<string, { total?: Record<string, number>; open?: Record<string, number> }>;
}

export interface AdminStub {
  requests: RecordedRequest[];
  /** Requests whose path starts with `prefix`. */
  to: (prefix: string) => RecordedRequest[];
  state: {
    version: number;
    config: SystemConfig;
    accounts: StubAccount[];
    audit: StubAudit[];
    session: SessionState;
    databaseAvailable: boolean;
    source: "DATABASE" | "SNAPSHOT" | "SEED_FILE";
    refs: NonNullable<AdminStubOptions["refs"]>;
    /** Call signs whose retirement the stub answers `CONFIRM_REQUIRED` until the request carries `confirmed: true`. */
    confirmRetire: Set<string>;
  };
  /** Answers the next matching request with `reply` instead of the normal answer. One shot. */
  queue: (method: string, path: RegExp, reply: StubReply) => void;
  /** Another administrator changes the configuration: version up by one, one audit entry. */
  externalChange: (mutate: (config: SystemConfig) => void, actor?: string) => void;
  /** Logs of the page: every `console` message text. Used to check that no secret is logged. */
  consoleText: () => string[];
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}): StubReply => ({ status, body, headers });

/** An audit entry list: newest first by id, an hour apart, with values the audit view can show with units. */
export function makeAudit(count: number): StubAudit[] {
  const parts: Array<{ part: string; key: string; old: unknown; next: unknown }> = [
    { part: "hydration", key: "1", old: { maxConcreteAgeMin: 80, warningThresholdMin: 30 }, next: { maxConcreteAgeMin: 90, warningThresholdMin: 30 } },
    { part: "callSigns", key: "TD-01", old: { vehicleClass: "DUMP_TRUCK", nominalTons: 18 }, next: { vehicleClass: "DUMP_TRUCK", nominalTons: 18.5 } },
    { part: "loadingSites", key: "TAPANA_QTZ", old: { freeMinutes: 45, ratePerMinuteTTD: 4.5 }, next: { freeMinutes: 60, ratePerMinuteTTD: 5 } },
    { part: "map", key: "1", old: { west: -61.9, south: 10, east: -60.9, north: 10.8 }, next: { west: -61.95, south: 10.03, east: -60.89, north: 10.85 } },
    { part: "ACCOUNT", key: "bob", old: null, next: { username: "bob", enabled: true, mustChangePassword: true } },
    { part: "sites", key: "P_FIXTURE_POUR", old: null, next: { name: "Fixture Pour Site", lat: 10.55, lon: -61.35 } },
  ];
  const out: StubAudit[] = [];
  for (let i = 0; i < count; i += 1) {
    const p = parts[i % parts.length]!;
    out.push({
      id: count - i,
      version: Math.max(1, count - i),
      part: p.part,
      entityKey: p.key,
      action: p.old === null ? "CREATE" : "UPDATE",
      actorKind: "ACCOUNT",
      actorName: i % 3 === 0 ? "bob" : "ann",
      at: new Date(FIXED_TIME.getTime() - i * 3_600_000).toISOString(),
      oldValue: p.old,
      newValue: p.next,
      remoteAddr: "192.168.1.20",
    });
  }
  return out;
}

const DEFAULT_ACCOUNTS = (): StubAccount[] => [
  { username: "ann", enabled: true, mustChangePassword: false, lastSignInAt: new Date(FIXED_TIME.getTime() - 600_000).toISOString(), createdBy: "host-cli" },
  { username: "bob", enabled: true, mustChangePassword: true, createdBy: "ann" },
  { username: "cy", enabled: false, mustChangePassword: false, lastSignInAt: "2025-03-01T15:20:00Z", createdBy: "ann" },
];

const CONFIG_PART_LIST = [
  "vehicleClasses", "callSigns", "sites", "loadingSites", "lowStock", "returnReasons", "statusLabels",
  "hydration", "transport", "beacon", "tickets", "pour", "theme", "server", "map",
];

/** Installs the stub on `page`. Call it before `page.goto`. */
export async function stubAdminApi(page: Page, opts: AdminStubOptions = {}): Promise<AdminStub> {
  const account = opts.username ?? "ann";
  const accounts = opts.accounts ?? DEFAULT_ACCOUNTS();
  const state: AdminStub["state"] = {
    version: opts.version ?? 8,
    config: structuredClone(testConfig) as unknown as SystemConfig,
    accounts,
    audit: makeAudit(opts.auditCount ?? 12),
    session: opts.session ?? "signed-in",
    databaseAvailable: opts.databaseAvailable ?? true,
    source: opts.source ?? "DATABASE",
    refs: opts.refs ?? {
      "TD-01": { total: { frames: 12, trucks: 1, tickets: 3 }, open: { open_tickets: 0, active_hydration_timers: 0, open_loads: 0 } },
    },
    confirmRetire: new Set<string>(),
  };
  const requests: RecordedRequest[] = [];
  const queued: Array<{ method: string; path: RegExp; reply: StubReply }> = [];
  const consoleLines: string[] = [];
  let tempIndex = 0;
  page.on("console", (m) => consoleLines.push(m.text()));

  const nextTemp = (): string => TEMP_PASSWORDS[tempIndex++ % TEMP_PASSWORDS.length]!;
  const view = (a: StubAccount) => ({ ...a });

  const referencesOf = (): Record<string, Record<string, Record<string, Record<string, number>>>> => {
    const callSigns: Record<string, Record<string, Record<string, number>>> = {};
    for (const key of Object.keys(state.config.callSigns)) {
      const r = state.refs[key];
      callSigns[key] = {
        total: { frames: 0, trucks: 0, positions: 0, tonnage_log: 0, tickets: 0, pour_records: 0, hydration_timers: 0, alerts: 0, ...(r?.total ?? {}) },
        open: { open_tickets: 0, active_hydration_timers: 0, open_loads: 0, ...(r?.open ?? {}) },
      };
    }
    const vehicleClasses: Record<string, Record<string, Record<string, number>>> = {};
    for (const key of Object.keys(state.config.vehicleClasses)) {
      const signs = Object.values(state.config.callSigns).filter((c) => c.vehicleClass === key).length;
      vehicleClasses[key] = { total: { cfg_call_signs: signs, trucks: 0 } };
    }
    const returnReasons: Record<string, Record<string, Record<string, number>>> = {};
    for (const r of state.config.pour.returnReasons) {
      returnReasons[String(r.code)] = { total: { pour_records: r.code === 1 ? 4 : 0, returned_concrete: 0, volume_audit: 0 } };
    }
    return { callSigns, vehicleClasses, returnReasons };
  };

  const record = (route: Route, path: string, query: Record<string, string>): RecordedRequest => {
    const req = route.request();
    let body: Record<string, unknown> | null = null;
    const raw = req.postData();
    if (raw) {
      try {
        body = JSON.parse(raw) as Record<string, unknown>;
      } catch {
        body = null;
      }
    }
    const rec: RecordedRequest = { method: req.method(), path, query, body, csrf: req.headers()["x-ghostlink-csrf"] ?? null };
    requests.push(rec);
    return rec;
  };

  const audit = (part: string, key: string, action: string, oldValue: unknown, newValue: unknown, actor: string) => {
    const id = (state.audit[0]?.id ?? 0) + 1;
    state.audit.unshift({
      id, version: state.version, part, entityKey: key, action, actorKind: "ACCOUNT", actorName: actor,
      at: FIXED_TIME.toISOString(), oldValue, newValue, remoteAddr: "192.168.1.20",
    });
  };

  const change = (rec: RecordedRequest, part: string, key: string | undefined, action: "create" | "update" | "delete" | "retire" | "restore"): StubReply => {
    const body = rec.body ?? {};
    if (!CONFIG_PART_LIST.includes(part)) return json(404, { error: `Configuration part ${part} does not exist.`, code: "UNKNOWN_PART" });
    if (typeof body.baseVersion !== "number") return json(400, { error: "Field baseVersion is missing.", code: "BAD_REQUEST", field: "baseVersion" });
    if (body.baseVersion !== state.version) {
      const last = state.audit.find((a) => a.part !== "ACCOUNT" && a.part !== "AUTH");
      return json(409, {
        error: "The configuration changed after you loaded it.", code: "CONFLICT", currentVersion: state.version,
        lastActor: last?.actorName ?? "bob", lastAt: last?.at ?? FIXED_TIME.toISOString(),
      });
    }
    const effectiveKey = key ?? (action === "create" ? String(body.key ?? "") : "1");
    if (action === "retire" && state.confirmRetire.has(effectiveKey) && body.confirmed !== true) {
      return json(409, { error: `Call sign ${effectiveKey} has open tickets and an active hydration timer. Confirm to retire it anyway.`, code: "CONFIRM_REQUIRED", confirmRequired: true });
    }
    const op = (action === "create" || action === "update"
      ? { part: part as ConfigPart, action, key: effectiveKey, value: body.value }
      : { part: part as ConfigPart, action, key: effectiveKey }) as ChangeOp;
    let built;
    try {
      built = applyChange(state.config, op);
    } catch (e) {
      if (e instanceof ChangeError) {
        const status = e.code === "NOT_FOUND" ? 404 : e.code === "BAD_VALUE" ? 422 : 409;
        return json(status, { error: e.message, code: e.code });
      }
      throw e;
    }
    if (!built.changed) return json(200, { version: state.version, changed: false });
    const checked = validateConfig(built.candidate);
    if (!checked.valid) {
      const errors = checked.errors.map((message) => ({
        part, ...(part === "callSigns" || part === "sites" || part === "vehicleClasses" || part === "returnReasons" || part === "loadingSites" || part === "lowStock" || part === "statusLabels"
          ? { entity: effectiveKey } : {}),
        field: /^[A-Za-z0-9_.[\]-]+/.exec(message)?.[0] ?? part, message,
      }));
      return json(422, { error: `Change to ${part} is invalid: ${checked.errors.join("; ")}. Correct the values and save again.`, code: "INVALID", errors });
    }
    state.config = built.candidate;
    state.version += 1;
    for (const a of built.audit) audit(a.part, a.entityKey, a.action, a.oldValue, a.newValue, account);
    return json(200, { version: state.version, changed: true });
  };

  const handle = async (route: Route): Promise<void> => {
    const url = new URL(route.request().url());
    const path = url.pathname.replace(/^\/api\/admin\//, "").replace(/\/$/, "");
    const query = Object.fromEntries(url.searchParams.entries());
    const rec = record(route, path, query);
    const reply = (r: StubReply) => route.fulfill({
      status: r.status, contentType: "application/json", headers: { "Cache-Control": "no-store", ...(r.headers ?? {}) }, body: JSON.stringify(r.body),
    });

    const hit = queued.findIndex((q) => q.method === rec.method && q.path.test(path));
    if (hit >= 0) return reply(queued.splice(hit, 1)[0]!.reply);

    // Public routes: the status, and sign-in.
    if (path === "status" && rec.method === "GET") {
      if (!state.databaseAvailable) return reply(json(200, { accountsExist: true, authenticated: false, databaseAvailable: false }));
      const signedIn = state.session !== "signed-out";
      return reply(json(200, {
        accountsExist: opts.accountsExist ?? true, authenticated: signedIn, databaseAvailable: true,
        ...(signedIn ? { username: account, mustChangePassword: state.session === "must-change", csrfToken: CSRF_TOKEN } : {}),
      }));
    }
    if (!state.databaseAvailable) return reply(json(503, { error: "The database is unavailable.", code: "DATABASE_UNAVAILABLE" }));
    if (path === "session" && rec.method === "POST") {
      const password = String(rec.body?.password ?? "");
      if (password === "locked-pass") {
        const until = new Date(FIXED_TIME.getTime() + 15 * 60_000).toISOString();
        return reply(json(429, { error: "Too many failed sign-ins.", code: "LOCKED", lockedUntil: until }, { "Retry-After": "900" }));
      }
      if (password === CORRECT_PASSWORD || password === TEMP_PASSWORD) {
        state.session = password === TEMP_PASSWORD ? "must-change" : "signed-in";
        return reply(json(200, { username: account, mustChangePassword: state.session === "must-change", csrfToken: CSRF_TOKEN }));
      }
      return reply(json(401, { error: SIGN_IN_FAILED, code: "SIGN_IN_FAILED" }));
    }

    // Everything else needs a session, and a change needs the CSRF token.
    if (state.session === "signed-out") return reply(json(401, { error: "Sign in.", code: "UNAUTHENTICATED" }));
    if (rec.method !== "GET" && rec.csrf !== CSRF_TOKEN) return reply(json(403, { error: "The request failed the cross-site check.", code: "CSRF" }));
    if (path === "session" && rec.method === "DELETE") {
      state.session = "signed-out";
      return reply(json(200, { signedOut: true }));
    }
    if (path === "password" && rec.method === "POST") {
      const current = String(rec.body?.currentPassword ?? "");
      const next = String(rec.body?.newPassword ?? "");
      if (current !== CORRECT_PASSWORD && current !== TEMP_PASSWORD) {
        return reply(json(403, { error: "The current password is not correct. Enter the current password again.", code: "CURRENT_PASSWORD_WRONG" }));
      }
      if (next === "password1234") {
        return reply(json(422, { error: "The password is on the list of common passwords. Choose a different password.", field: "newPassword", rule: "common", code: "PASSWORD_POLICY" }));
      }
      state.session = "signed-in";
      return reply(json(200, { changed: true }));
    }
    if (state.session === "must-change") {
      return reply(json(403, { error: "The password must be changed before anything else.", code: "PASSWORD_CHANGE_REQUIRED" }));
    }

    if (path === "config" && rec.method === "GET") {
      return reply(json(200, { version: state.version, source: state.source, bootstrap: state.config.db, config: state.config, references: referencesOf() }));
    }
    const cfg = /^config\/([A-Za-z]+)(?:\/([^/]+))?(?:\/(retire|restore))?$/.exec(path);
    if (cfg) {
      const [, part, rawKey, verb] = cfg as unknown as [string, string, string | undefined, "retire" | "restore" | undefined];
      const key = rawKey === undefined ? undefined : decodeURIComponent(rawKey);
      if (verb) return reply(change(rec, part, key, verb));
      if (rec.method === "POST") return reply(change(rec, part, key, "create"));
      if (rec.method === "PUT") return reply(change(rec, part, key, "update"));
      if (rec.method === "DELETE") return reply(change(rec, part, key, "delete"));
    }

    if (path === "audit" && rec.method === "GET") {
      const limit = Math.min(Number(query.limit ?? 200), 200);
      let list = state.audit.filter((a) => {
        if (query.part && a.part !== query.part) return false;
        if (query.entity && a.entityKey !== query.entity) return false;
        if (query.actor && a.actorName !== query.actor) return false;
        if (query.from && Date.parse(a.at) < Date.parse(query.from)) return false;
        if (query.to && Date.parse(a.at) > Date.parse(query.to)) return false;
        if (query.cursor && a.id >= Number(query.cursor)) return false;
        return true;
      });
      const more = list.length > limit;
      list = list.slice(0, limit);
      return reply(json(200, { entries: list, nextCursor: more ? list[list.length - 1]!.id : null }));
    }

    if (path === "accounts" && rec.method === "GET") return reply(json(200, { accounts: state.accounts.map(view) }));
    if (path === "accounts" && rec.method === "POST") {
      const name = String(rec.body?.username ?? "").toLowerCase();
      if (!/^[a-z0-9][a-z0-9._-]{2,31}$/.test(name)) return reply(json(422, { error: "The Admin Username is not accepted.", field: "username", rule: "pattern", code: "USERNAME_INVALID" }));
      if (state.accounts.some((a) => a.username === name)) return reply(json(409, { error: "The username already exists. Choose a different username.", code: "DUPLICATE" }));
      const created: StubAccount = { username: name, enabled: true, mustChangePassword: true, createdBy: account };
      state.accounts.push(created);
      audit("ACCOUNT", name, "CREATE", null, { username: name, enabled: true, mustChangePassword: true }, account);
      return reply(json(201, { account: view(created), temporaryPassword: nextTemp() }));
    }
    const acc = /^accounts\/([^/]+)(\/reset-password)?$/.exec(path);
    if (acc) {
      const name = decodeURIComponent(acc[1]!);
      const row = state.accounts.find((a) => a.username === name);
      if (!row) return reply(json(404, { error: "The administrator account does not exist. Reload the list.", code: "NOT_FOUND" }));
      const lastAdmin = row.enabled && state.accounts.filter((a) => a.enabled).length === 1;
      if (acc[2] && rec.method === "POST") {
        row.mustChangePassword = true;
        delete row.lockedUntil;
        return reply(json(200, { account: view(row), temporaryPassword: nextTemp() }));
      }
      if (rec.method === "PUT") {
        const enabled = rec.body?.enabled === true;
        if (!enabled && lastAdmin) return reply(json(409, { error: "At least one enabled administrator must remain. Enable another account first.", code: "LAST_ENABLED_ADMIN" }));
        row.enabled = enabled;
        if (!enabled && name === account) state.session = "signed-out";
        return reply(json(200, { account: view(row) }));
      }
      if (rec.method === "DELETE") {
        if (lastAdmin) return reply(json(409, { error: "At least one enabled administrator must remain. Enable another account first.", code: "LAST_ENABLED_ADMIN" }));
        state.accounts.splice(state.accounts.indexOf(row), 1);
        if (name === account) state.session = "signed-out";
        return reply(json(200, { deleted: true }));
      }
    }
    return reply(json(404, { error: `No stub for ${rec.method} ${path}.` }));
  };

  await page.route(/\/api\/admin\//, handle);

  return {
    requests,
    to: (prefix) => requests.filter((r) => r.path.startsWith(prefix)),
    state,
    queue: (method, path, reply) => { queued.push({ method, path, reply }); },
    externalChange: (mutate, actor = "bob") => {
      const next = structuredClone(state.config);
      mutate(next);
      state.config = next;
      state.version += 1;
      audit("hydration", "1", "UPDATE", null, null, actor);
    },
    consoleText: () => consoleLines,
  };
}

export interface SettingsSession {
  stub: AdminStub;
  /** Fails when the page asked a host other than the GhostLink server (Req 50.9). */
  assertNoExternal: () => void;
  /** Hosts of every request of the page. */
  hosts: () => string[];
}

/**
 * Prepares a page for `/dashboard/settings`: the stub of the Admin API, the guard against requests to other hosts, the project
 * theme in storage, the dev overlay hidden and the clock fixed at FIXED_TIME. It does not open the page.
 */
export async function prepareSettings(page: Page, testInfo: TestInfo, opts: AdminStubOptions = {}): Promise<SettingsSession> {
  const theme = themeFor(testInfo);
  const external = await blockExternalRequests(page);
  const seen = new Set<string>();
  page.on("request", (r) => seen.add(new URL(r.url()).host));
  const stub = await stubAdminApi(page, opts);
  await page.clock.setFixedTime(FIXED_TIME);
  await page.addInitScript((t) => {
    try {
      if (!sessionStorage.getItem("e2e-theme-seeded")) {
        sessionStorage.setItem("e2e-theme-seeded", "1");
        localStorage.setItem("ghostlink_dash_theme", t);
      }
    } catch {
      /* storage unavailable */
    }
  }, theme);
  // The Next.js dev indicator is a fixed badge that axe counts as an obscuring element. Hide it (dev tooling only).
  await page.addInitScript({
    content: `(function () {
      function hide() {
        if (!document.documentElement || document.getElementById("e2e-hide-dev-overlay")) return;
        var s = document.createElement("style");
        s.id = "e2e-hide-dev-overlay";
        s.textContent = "nextjs-portal { display: none !important; }";
        (document.head || document.documentElement).appendChild(s);
      }
      hide();
      new MutationObserver(hide).observe(document, { childList: true, subtree: true });
    })();`,
  });
  return { stub, assertNoExternal: () => external.assertNone(), hosts: () => [...seen] };
}

/** Signs in through the form of the page, as an administrator would. */
export async function signInThroughForm(page: Page, password = CORRECT_PASSWORD): Promise<void> {
  await page.getByLabel("Admin username").fill("ann");
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "SIGN IN" }).click();
}

/** Opens `/dashboard/settings` and waits until the page is hydrated and has left its checking state. */
export async function openSettings(page: Page): Promise<void> {
  await page.goto("/dashboard/settings");
  await page.evaluate(() => document.fonts.ready);
  await expect(page.getByRole("heading", { level: 1, name: "GHOSTLINK SETTINGS" })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText(/^Settings is checking/)).toHaveCount(0, { timeout: 30_000 });
}
