// AdminService: sign-in, sessions, own password change, account management and the Host Command operations
// (ghostlink-admin-maps Req 8.11, 8.13-8.16, 9.1-9.2, 9.8-9.13, 9.16-9.21, 11.9-11.11, 25.3-25.19).
//
// Every state change and its audit entry share one repo transaction, so a failed audit write rolls the change back
// (Req 11.2). No password, Temporary Password, hash or session token goes into an audit entry, an error message or a
// log line. The only places a secret leaves this module are the sign-in result (the session token, to set the cookie)
// and the create and reset results (the Temporary Password, once, to the administrator who asked, Req 8.12).
// Audit entries keep the Configuration Version unchanged for account changes (Req 25.17): `configVersion` only
// reads the active version to stamp them.
import { userInfo } from "node:os";
import type { Actor } from "../config/actor";
import type { ConfigAuditEntry } from "../config/config-repo";
import type { AccountRecord, AccountRepo, AccountRepoTransaction } from "./account-repo";
import { DuplicateUsernameError, SessionInsertError } from "./account-repo";
import { planAccountChange, type AccountRefusal } from "./account-rules";
import { attempt, isLocked, retryAfterSeconds, type LockoutState } from "./lockout";
import {
  DEFAULT_SCRYPT_PARAMS,
  generateTemporaryPassword,
  hashPassword,
  needsRehash,
  normalisePassword,
  validatePasswordPolicy,
  verifyPassword,
  type PasswordRule,
  type ScryptParams,
} from "./password";
import {
  ABSOLUTE_TIMEOUT_MS,
  SESSION_COOKIE_NAME,
  csrfFor,
  evaluateSession,
  hashToken,
  newToken,
} from "./session";
import { normaliseUsername, validateUsername } from "./username";

export type AdminErrorCode =
  | "INVALID_CREDENTIALS"
  | "LOCKED"
  | "UNAUTHENTICATED"
  | "PASSWORD_CHANGE_REQUIRED"
  | "CURRENT_PASSWORD_WRONG"
  | "SAME_PASSWORD"
  | "PASSWORD_POLICY"
  | "USERNAME_INVALID"
  | "LAST_ENABLED_ADMIN"
  | "DUPLICATE"
  | "NOT_FOUND"
  | "RESERVED"
  | "ACCOUNT_EXISTS";

/** A refused request. `status` is the HTTP status the handler sends. */
export interface Refusal {
  ok: false;
  status: 401 | 403 | 404 | 409 | 422 | 429;
  code: AdminErrorCode;
  message: string;
  /** The form field a 422 names. */
  field?: "username" | "password" | "newPassword";
  /** The rule that failed, for a 422. */
  rule?: string;
  /** For 429. */
  retryAfterSeconds?: number;
  lockedUntil?: Date;
}

/** The part of an account the API shows. Never the hash. */
export interface AccountView {
  id: number;
  username: string;
  enabled: boolean;
  mustChangePassword: boolean;
  lockedUntil: Date | null;
  lastSignInAt: Date | null;
  createdBy: string;
}

export interface SignInSuccess {
  ok: true;
  /** The session token, for the cookie. Shown to nobody else and never stored. */
  token: string;
  csrfToken: string;
  mustChangePassword: boolean;
  username: string;
}

export interface AdminAuth {
  ok: true;
  account: AccountView;
  sessionId: number;
  csrfToken: string;
  mustChangePassword: boolean;
  /** The Actor of every change this request makes (Req 11.9). */
  actor: Actor;
}

export interface AdminStatus {
  accountsExist: boolean;
  authenticated: boolean;
  username?: string;
  mustChangePassword?: boolean;
  csrfToken?: string;
}

export interface RequestContext {
  remoteAddr?: string | null;
}

export interface AdminServiceOptions {
  repo: AccountRepo;
  now?: () => Date;
  /** The Configuration Version stamped on audit entries. Account changes never change it (Req 25.17). */
  configVersion?: () => number;
  /** Current scrypt cost. Tests pass a weak cost; production uses the default (Req 8.9). */
  scryptParams?: ScryptParams;
  /** Operating system user name for Host Commands. */
  osUser?: () => string;
}

const GENERIC_SIGN_IN_FAILURE =
  "Sign-in failed. The username or password is not correct. Check both, or ask another administrator to reset the password.";
const MUST_REMAIN = "At least one enabled administrator must remain. Enable or create another administrator, then try again.";

const PASSWORD_RULE_TEXT: Record<PasswordRule, string> = {
  length: "The password is not 10 to 128 characters long. Use 10 to 128 characters.",
  common: "The password is on the list of common passwords. Choose a different password.",
  username: "The password equals the username. Choose a different password.",
};

const REFUSAL_FROM_RULE: Record<AccountRefusal, Pick<Refusal, "status" | "code" | "message">> = {
  LAST_ENABLED_ADMIN: { status: 409, code: "LAST_ENABLED_ADMIN", message: MUST_REMAIN },
  DUPLICATE: { status: 409, code: "DUPLICATE", message: "The username already exists. Choose a different username." },
  NOT_FOUND: { status: 404, code: "NOT_FOUND", message: "The administrator account does not exist. Reload the list." },
  RESERVED: { status: 422, code: "RESERVED", message: "The username is reserved. Choose a different username." },
};

const unauthenticated = (): Refusal => ({
  ok: false, status: 401, code: "UNAUTHENTICATED", message: "No valid administrator session. Sign in again.",
});

const fromRule = (r: AccountRefusal): Refusal => ({ ok: false, ...REFUSAL_FROM_RULE[r] });

const passwordRefusal = (rule: PasswordRule, field: "password" | "newPassword"): Refusal => ({
  ok: false, status: 422, code: "PASSWORD_POLICY", message: PASSWORD_RULE_TEXT[rule], field, rule,
});

/** The value of the session cookie in a `Cookie` header, or undefined. */
export function parseSessionCookie(header: string | null | undefined): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() === SESSION_COOKIE_NAME) {
      const value = part.slice(eq + 1).trim();
      return value.length > 0 ? value : undefined;
    }
  }
  return undefined;
}

export function toAccountView(a: AccountRecord): AccountView {
  return {
    id: a.id,
    username: a.username,
    enabled: a.enabled,
    mustChangePassword: a.mustChangePassword,
    lockedUntil: a.lockedUntil,
    lastSignInAt: a.lastSignInAt,
    createdBy: a.createdBy,
  };
}

const lockoutOf = (a: AccountRecord): LockoutState => ({ failedCount: a.failedCount, lockedUntil: a.lockedUntil });

/** The Actor of an authenticated account request (Req 11.9). */
export function accountActor(account: Pick<AccountRecord, "id" | "username">, remoteAddr?: string | null): Actor {
  return { kind: "ACCOUNT", accountId: account.id, username: account.username, remoteAddr: remoteAddr ?? null };
}

/** The Actor of a Host Command: `host-cli` with the operating system user name (Req 11.11). */
export function hostActor(osUser: string): Actor {
  return { kind: "HOST_CLI", accountId: null, username: `host-cli:${osUser}`.slice(0, 64), remoteAddr: null };
}

function defaultOsUser(): string {
  try {
    return userInfo().username || "unknown";
  } catch {
    return "unknown";
  }
}

export class AdminService {
  private readonly repo: AccountRepo;
  private readonly now: () => Date;
  private readonly version: () => number;
  private readonly params: ScryptParams;
  private readonly osUser: () => string;
  private dummy?: Promise<string>;

  constructor(opts: AdminServiceOptions) {
    this.repo = opts.repo;
    this.now = opts.now ?? (() => new Date());
    this.version = opts.configVersion ?? (() => 0);
    this.params = opts.scryptParams ?? DEFAULT_SCRYPT_PARAMS;
    this.osUser = opts.osUser ?? defaultOsUser;
  }

  // -------------------------------------------------------------------------------------------------------------------
  // Helpers
  // -------------------------------------------------------------------------------------------------------------------

  /** A hash of the current cost for a password nobody knows, so an unknown account costs as much as a known one (Req 9.2). */
  private dummyHash(): Promise<string> {
    this.dummy ??= hashPassword(generateTemporaryPassword() + generateTemporaryPassword(), this.params);
    return this.dummy;
  }

  private audit(
    actor: Actor,
    at: Date,
    part: "ACCOUNT" | "AUTH",
    entityKey: string,
    action: ConfigAuditEntry["action"],
    oldValue: unknown,
    newValue: unknown,
  ): ConfigAuditEntry {
    return {
      version: this.version(),
      part,
      entityKey,
      action,
      actorKind: actor.kind,
      actorAccountId: actor.accountId,
      actorName: actor.username,
      at,
      oldValue: oldValue ?? null,
      newValue: newValue ?? null,
      remoteAddr: actor.remoteAddr?.slice(0, 45) ?? null,
    };
  }

  /** Audit view of an account: names and flags only, never a hash (Req 25.16). */
  private static facts(a: AccountRecord): { username: string; enabled: boolean; mustChangePassword: boolean } {
    return { username: a.username, enabled: a.enabled, mustChangePassword: a.mustChangePassword };
  }

  // -------------------------------------------------------------------------------------------------------------------
  // Sign-in, sessions, own password
  // -------------------------------------------------------------------------------------------------------------------

  /**
   * Sign-in (Req 9.1, 9.2, 9.16-9.21). Order: lockout check (no password comparison while locked, Req 9.17), then one
   * scrypt verification whether the account exists, is disabled or not (a dummy hash stands in), then the lockout state.
   * Every failure of the three kinds returns the same 401 message.
   */
  async signIn(username: string, password: string, ctx: RequestContext = {}): Promise<SignInSuccess | Refusal> {
    const name = normaliseUsername(typeof username === "string" ? username : "");
    const secret = typeof password === "string" ? password : "";
    const now = this.now();
    const dummy = await this.dummyHash();

    return this.repo.transaction(async (tx): Promise<SignInSuccess | Refusal> => {
      const account = name.length > 0 && name.length <= 64 ? await tx.findByUsername(name, { lock: true }) : undefined;
      const usable = account !== undefined && account.enabled;

      if (usable && isLocked(lockoutOf(account), now)) {
        return {
          ok: false, status: 429, code: "LOCKED",
          message: "Sign-in is locked for this account after repeated failures. Try again after the lockout ends.",
          retryAfterSeconds: retryAfterSeconds(lockoutOf(account), now),
          lockedUntil: account.lockedUntil ?? undefined,
        };
      }

      const verified = await verifyPassword(secret, usable ? account.passwordHash : dummy);
      const ok = verified && usable;

      if (!usable) {
        // Unknown name: the entity key is `unknown`, never the submitted text (Req 9.21). A disabled account is
        // audited under its real name, but its state does not change.
        const entries = account
          ? [this.audit(accountActor(account, ctx.remoteAddr), now, "AUTH", account.username, "AUTH", null, { event: "SIGN_IN_FAILED" })]
          : [this.audit({ kind: "SYSTEM", accountId: null, username: "unknown", remoteAddr: ctx.remoteAddr ?? null }, now, "AUTH", "unknown", "AUTH", null, { event: "SIGN_IN_FAILED" })];
        await tx.appendAudit(entries);
        return { ok: false, status: 401, code: "INVALID_CREDENTIALS", message: GENERIC_SIGN_IN_FAILURE };
      }

      const result = attempt(lockoutOf(account), ok, now);
      const actor = accountActor(account, ctx.remoteAddr);

      if (!ok) {
        await tx.update(account.id, { failedCount: result.state.failedCount, lockedUntil: result.state.lockedUntil });
        const entries = [this.audit(actor, now, "AUTH", account.username, "AUTH", null, { event: "SIGN_IN_FAILED" })];
        if (result.outcome === "locked-now") {
          entries.push(this.audit(actor, now, "AUTH", account.username, "AUTH", null, {
            event: "LOCKOUT_STARTED", lockedUntil: result.state.lockedUntil?.toISOString(),
          }));
        }
        await tx.appendAudit(entries);
        return { ok: false, status: 401, code: "INVALID_CREDENTIALS", message: GENERIC_SIGN_IN_FAILURE };
      }

      const patch: Parameters<AccountRepoTransaction["update"]>[1] = {
        failedCount: 0, lockedUntil: null, lastSignInAt: now,
      };
      if (needsRehash(account.passwordHash, this.params)) patch.passwordHash = await hashPassword(secret, this.params);
      await tx.update(account.id, patch);

      let token = newToken();
      for (let tries = 0; ; tries += 1) {
        try {
          await tx.insertSession({
            accountId: account.id,
            tokenHash: hashToken(token),
            createdAt: now,
            lastSeenAt: now,
            absoluteExpiresAt: new Date(now.getTime() + ABSOLUTE_TIMEOUT_MS),
          });
          break;
        } catch (e) {
          if (!(e instanceof SessionInsertError) || tries >= 2) throw e;
          token = newToken();
        }
      }
      await tx.appendAudit([this.audit(actor, now, "AUTH", account.username, "AUTH", null, { event: "SIGN_IN" })]);
      return {
        ok: true, token, csrfToken: csrfFor(token), mustChangePassword: account.mustChangePassword, username: account.username,
      };
    });
  }

  /** Ends the session of the cookie. Always succeeds; an unknown or ended session is a no-op (Req 9.9, 9.21). */
  async signOut(cookie: string | null | undefined, ctx: RequestContext = {}): Promise<void> {
    const token = parseSessionCookie(cookie);
    if (!token) return;
    const now = this.now();
    await this.repo.transaction(async (tx) => {
      const session = await tx.findSessionByHash(hashToken(token));
      if (!session) return;
      const account = await tx.findById(session.accountId);
      await tx.deleteSession(session.id);
      if (account) {
        await tx.appendAudit([
          this.audit(accountActor(account, ctx.remoteAddr), now, "AUTH", account.username, "AUTH", null, { event: "SIGN_OUT" }),
        ]);
      }
    });
  }

  /**
   * Resolves the session cookie to an account, a session and the CSRF Token, and touches `last_seen_at` on every
   * authenticated request so the idle timeout is exact (design: Idle timeout; Req 9.6). A session past a timeout, or
   * of a disabled account, is treated as absent and removed; it is never touched, so a late cleanup cannot extend it.
   *
   * While the account must change its password, every caller gets 403 PASSWORD_CHANGE_REQUIRED unless it passes
   * `allowPasswordChangeRequired`, which only status, sign-out and the password change do (Req 25.11).
   */
  async authenticate(
    cookie: string | null | undefined,
    opts: { now?: Date; allowPasswordChangeRequired?: boolean } & RequestContext = {},
  ): Promise<AdminAuth | Refusal> {
    const token = parseSessionCookie(cookie);
    if (!token || token.length > 128) return unauthenticated();
    const now = opts.now ?? this.now();
    return this.repo.transaction(async (tx): Promise<AdminAuth | Refusal> => {
      const session = await tx.findSessionByHash(hashToken(token));
      if (!session) return unauthenticated();
      const account = await tx.findById(session.accountId);
      const status = evaluateSession(session, account?.enabled === true, now);
      if (!account || status !== "valid") {
        await tx.deleteSession(session.id);
        return unauthenticated();
      }
      if (account.mustChangePassword && !opts.allowPasswordChangeRequired) {
        // The session is live (it is touched), but only the password change may use it.
        await tx.touchSession(session.id, now);
        return {
          ok: false, status: 403, code: "PASSWORD_CHANGE_REQUIRED",
          message: "The password must be changed before anything else. Change the password, then try again.",
        };
      }
      await tx.touchSession(session.id, now);
      return {
        ok: true,
        account: toAccountView(account),
        sessionId: session.id,
        csrfToken: csrfFor(token),
        mustChangePassword: account.mustChangePassword,
        actor: accountActor(account, opts.remoteAddr),
      };
    });
  }

  /** `GET /api/admin/status` data (Req 8.17, 9.14). */
  async status(cookie: string | null | undefined, ctx: RequestContext = {}): Promise<AdminStatus> {
    const accountsExist = (await this.repo.transaction((tx) => tx.list())).length > 0;
    const auth = await this.authenticate(cookie, { ...ctx, allowPasswordChangeRequired: true });
    if (!auth.ok) return { accountsExist, authenticated: false };
    return {
      accountsExist,
      authenticated: true,
      username: auth.account.username,
      mustChangePassword: auth.mustChangePassword,
      csrfToken: auth.csrfToken,
    };
  }

  /**
   * Own password change (Req 9.10, 25.12). Verifies the current password, applies the policy, requires a different
   * password, replaces the hash, clears must-change and deletes every OTHER session of the account. The session that
   * made the change stays (design: revocation).
   */
  async changeOwnPassword(
    auth: Pick<AdminAuth, "account" | "sessionId" | "actor">,
    currentPassword: string,
    newPassword: string,
  ): Promise<{ ok: true } | Refusal> {
    const now = this.now();
    const current = typeof currentPassword === "string" ? currentPassword : "";
    const next = typeof newPassword === "string" ? newPassword : "";
    return this.repo.transaction(async (tx): Promise<{ ok: true } | Refusal> => {
      const account = await tx.findById(auth.account.id, { lock: true });
      if (!account || !account.enabled) return unauthenticated();
      if (!(await verifyPassword(current, account.passwordHash))) {
        return {
          ok: false, status: 403, code: "CURRENT_PASSWORD_WRONG",
          message: "The current password is not correct. Enter the current password again.",
        };
      }
      const policy = validatePasswordPolicy(next, account.username);
      if (!policy.ok) return passwordRefusal(policy.rule, "newPassword");
      if (normalisePassword(next) === normalisePassword(current)) {
        return {
          ok: false, status: 422, code: "SAME_PASSWORD", field: "newPassword", rule: "same",
          message: "The new password equals the current password. Choose a different password.",
        };
      }
      await tx.update(account.id, {
        passwordHash: await hashPassword(next, this.params),
        mustChangePassword: false,
        passwordChangedAt: now,
      });
      await tx.deleteSessionsOf(account.id, auth.sessionId);
      await tx.appendAudit([
        this.audit(auth.actor, now, "ACCOUNT", account.username, "UPDATE",
          { mustChangePassword: account.mustChangePassword },
          { mustChangePassword: false, event: "PASSWORD_CHANGED" }),
      ]);
      return { ok: true };
    });
  }

  // -------------------------------------------------------------------------------------------------------------------
  // Account management (Req 25)
  // -------------------------------------------------------------------------------------------------------------------

  async listAccounts(): Promise<AccountView[]> {
    return (await this.repo.transaction((tx) => tx.list())).map(toAccountView);
  }

  /** Creates an enabled account with a Temporary Password and must-change set (Req 25.3). The password is returned once. */
  async createAccount(actor: Actor, username: string): Promise<{ ok: true; account: AccountView; temporaryPassword: string } | Refusal> {
    const name = validateUsername(typeof username === "string" ? username : "");
    if (!name.ok) return usernameRefusal(name.rule);
    const temporaryPassword = generateTemporaryPassword();
    const passwordHash = await hashPassword(temporaryPassword, this.params);
    const now = this.now();
    return this.repo.transaction(async (tx) => {
      await tx.lockEnabledAccounts();
      const plan = planAccountChange(await tx.list(), { kind: "create", id: -1, username: name.username });
      if (!plan.ok) return fromRule(plan.refusal);
      let row: AccountRecord;
      try {
        row = await tx.insert({
          username: name.username, passwordHash, enabled: true, mustChangePassword: true,
          passwordChangedAt: now, createdAt: now, createdBy: actor.username,
        });
      } catch (e) {
        if (e instanceof DuplicateUsernameError) return fromRule("DUPLICATE");
        throw e;
      }
      await tx.appendAudit([this.audit(actor, now, "ACCOUNT", row.username, "CREATE", null, AdminService.facts(row))]);
      return { ok: true as const, account: toAccountView(row), temporaryPassword };
    });
  }

  /** Enables or disables an account. Disabling deletes every session of it (Req 25.5, 9.11). */
  async setEnabled(actor: Actor, username: string, enabled: boolean): Promise<{ ok: true; account: AccountView } | Refusal> {
    const now = this.now();
    return this.repo.transaction(async (tx) => {
      await tx.lockEnabledAccounts();
      const target = await tx.findByUsername(normaliseUsername(String(username)), { lock: true });
      if (!target) return fromRule("NOT_FOUND");
      const plan = planAccountChange(await tx.list(), { kind: enabled ? "enable" : "disable", id: target.id });
      if (!plan.ok) return fromRule(plan.refusal);
      if (target.enabled === enabled) return { ok: true as const, account: toAccountView(target) };
      await tx.update(target.id, { enabled });
      if (!enabled) await tx.deleteSessionsOf(target.id);
      await tx.appendAudit([
        this.audit(actor, now, "ACCOUNT", target.username, "UPDATE", { enabled: target.enabled }, { enabled }),
      ]);
      return { ok: true as const, account: toAccountView({ ...target, enabled }) };
    });
  }

  /** Replaces the password with a Temporary Password, sets must-change, clears the lockout and deletes all sessions (Req 25.6). */
  async resetPassword(actor: Actor, username: string): Promise<{ ok: true; account: AccountView; temporaryPassword: string } | Refusal> {
    const temporaryPassword = generateTemporaryPassword();
    const passwordHash = await hashPassword(temporaryPassword, this.params);
    const now = this.now();
    return this.repo.transaction(async (tx) => {
      await tx.lockEnabledAccounts();
      const target = await tx.findByUsername(normaliseUsername(String(username)), { lock: true });
      if (!target) return fromRule("NOT_FOUND");
      const patch = { passwordHash, mustChangePassword: true, failedCount: 0, lockedUntil: null, passwordChangedAt: now };
      await tx.update(target.id, patch);
      await tx.deleteSessionsOf(target.id);
      await tx.appendAudit([
        this.audit(actor, now, "ACCOUNT", target.username, "UPDATE",
          { mustChangePassword: target.mustChangePassword },
          { mustChangePassword: true, event: "PASSWORD_RESET" }),
      ]);
      return { ok: true as const, account: toAccountView({ ...target, ...patch }), temporaryPassword };
    });
  }

  /** Deletes an account and its sessions. Existing audit entries keep the actor name (Req 25.7). */
  async deleteAccount(actor: Actor, username: string): Promise<{ ok: true } | Refusal> {
    const now = this.now();
    return this.repo.transaction(async (tx) => {
      await tx.lockEnabledAccounts();
      const target = await tx.findByUsername(normaliseUsername(String(username)), { lock: true });
      if (!target) return fromRule("NOT_FOUND");
      const plan = planAccountChange(await tx.list(), { kind: "delete", id: target.id });
      if (!plan.ok) return fromRule(plan.refusal);
      await tx.deleteSessionsOf(target.id);
      await tx.delete(target.id);
      await tx.appendAudit([this.audit(actor, now, "ACCOUNT", target.username, "DELETE", AdminService.facts(target), null)]);
      return { ok: true as const };
    });
  }

  // -------------------------------------------------------------------------------------------------------------------
  // Host Commands (Req 8.13-8.16, 25.13, 25.14)
  // -------------------------------------------------------------------------------------------------------------------

  /** `admin:create`. Creates the first administrator, enabled, must-change cleared. Refused when any account exists (Req 8.15). */
  async createFirstAccountFromHost(
    username: string,
    password: string,
    osUser: string = this.osUser(),
  ): Promise<{ ok: true; account: AccountView } | Refusal> {
    const name = validateUsername(typeof username === "string" ? username : "");
    if (!name.ok) return usernameRefusal(name.rule);
    const policy = validatePasswordPolicy(typeof password === "string" ? password : "", name.username);
    if (!policy.ok) return passwordRefusal(policy.rule, "password");
    const actor = hostActor(osUser);
    const passwordHash = await hashPassword(password, this.params);
    const now = this.now();
    return this.repo.transaction(async (tx) => {
      await tx.lockEnabledAccounts();
      if ((await tx.list()).length > 0) {
        return {
          ok: false as const, status: 409 as const, code: "ACCOUNT_EXISTS" as const,
          message: "An administrator account already exists. Manage accounts in Settings, or run npm run admin:reset-password to recover a locked-out administrator.",
        };
      }
      let row: AccountRecord;
      try {
        row = await tx.insert({
          username: name.username, passwordHash, enabled: true, mustChangePassword: false,
          passwordChangedAt: now, createdAt: now, createdBy: actor.username,
        });
      } catch (e) {
        if (e instanceof DuplicateUsernameError) return fromRule("DUPLICATE");
        throw e;
      }
      await tx.appendAudit([this.audit(actor, now, "ACCOUNT", row.username, "CREATE", null, AdminService.facts(row))]);
      return { ok: true as const, account: toAccountView(row) };
    });
  }

  /**
   * `admin:reset-password`. Resets any account, including when every administrator is locked out: it sets the new
   * hash, sets must-change, clears the failure count and lockout, and deletes every session (Req 25.13).
   * An unknown username changes nothing (Req 25.14).
   */
  async resetPasswordFromHost(
    username: string,
    password: string,
    osUser: string = this.osUser(),
  ): Promise<{ ok: true; account: AccountView } | Refusal> {
    const name = normaliseUsername(typeof username === "string" ? username : "");
    const policy = validatePasswordPolicy(typeof password === "string" ? password : "", name);
    if (!policy.ok) return passwordRefusal(policy.rule, "password");
    const actor = hostActor(osUser);
    const passwordHash = await hashPassword(password, this.params);
    const now = this.now();
    return this.repo.transaction(async (tx) => {
      await tx.lockEnabledAccounts();
      const target = await tx.findByUsername(name, { lock: true });
      if (!target) return fromRule("NOT_FOUND");
      const patch = { passwordHash, mustChangePassword: true, failedCount: 0, lockedUntil: null, passwordChangedAt: now };
      await tx.update(target.id, patch);
      await tx.deleteSessionsOf(target.id);
      await tx.appendAudit([
        this.audit(actor, now, "ACCOUNT", target.username, "UPDATE",
          { mustChangePassword: target.mustChangePassword },
          { mustChangePassword: true, event: "PASSWORD_RESET" }),
      ]);
      return { ok: true as const, account: toAccountView({ ...target, ...patch }) };
    });
  }
}

function usernameRefusal(rule: "pattern" | "reserved"): Refusal {
  return rule === "reserved"
    ? { ok: false, status: 422, code: "RESERVED", field: "username", rule, message: REFUSAL_FROM_RULE.RESERVED.message }
    : {
        ok: false, status: 422, code: "USERNAME_INVALID", field: "username", rule,
        message: "The username must be 3 to 32 characters from a-z, 0-9, full stop, underscore and hyphen, and start with a letter or digit.",
      };
}
