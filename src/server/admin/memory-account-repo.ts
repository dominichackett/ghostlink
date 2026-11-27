// In-memory AccountRepo for tests and for code that runs without MySQL (ghostlink-admin-maps, Req 8.1, 9.5, 9.18, 25.9).
// A transaction works on a copy and replaces the state only when it resolves, so a throw rolls everything back.
// Transactions run one at a time, which gives the same serialisation the MySQL repo gets from its row locks.
import type { ConfigAuditEntry, ConfigAuditRow } from "../config/config-repo";
import {
  DuplicateUsernameError,
  SessionInsertError,
  type AccountPatch,
  type AccountRecord,
  type AccountRepo,
  type AccountRepoTransaction,
  type NewAccount,
  type NewSession,
  type SessionRecord,
} from "./account-repo";
import { IDLE_TIMEOUT_MS } from "./session";

interface State {
  accounts: AccountRecord[];
  sessions: SessionRecord[];
  audit: ConfigAuditRow[];
  nextAccountId: number;
  nextSessionId: number;
  nextAuditId: number;
}

const clone = <T>(v: T): T => structuredClone(v);

export class MemoryAccountRepo implements AccountRepo {
  private state: State = { accounts: [], sessions: [], audit: [], nextAccountId: 1, nextSessionId: 1, nextAuditId: 1 };
  private tail: Promise<void> = Promise.resolve();

  async readAudit(): Promise<ConfigAuditRow[]> {
    return clone(this.state.audit);
  }

  async transaction<T>(fn: (tx: AccountRepoTransaction) => Promise<T>): Promise<T> {
    const previous = this.tail;
    let release!: () => void;
    this.tail = new Promise<void>((resolve) => { release = resolve; });
    await previous;
    try {
      const work = clone(this.state);
      const value = await fn(new MemoryAccountTransaction(work));
      this.state = work; // commit
      return value;
    } finally {
      release();
    }
  }
}

class MemoryAccountTransaction implements AccountRepoTransaction {
  constructor(private readonly s: State) {}

  async lockEnabledAccounts(): Promise<AccountRecord[]> {
    return clone(this.s.accounts.filter((a) => a.enabled).sort((a, b) => a.id - b.id));
  }

  async findByUsername(username: string): Promise<AccountRecord | undefined> {
    const key = username.toLowerCase();
    return clone(this.s.accounts.find((a) => a.username === key));
  }

  async findById(id: number): Promise<AccountRecord | undefined> {
    return clone(this.s.accounts.find((a) => a.id === id));
  }

  async list(): Promise<AccountRecord[]> {
    return clone([...this.s.accounts].sort((a, b) => a.id - b.id));
  }

  async insert(account: NewAccount): Promise<AccountRecord> {
    const username = account.username.toLowerCase();
    if (this.s.accounts.some((a) => a.username === username)) throw new DuplicateUsernameError(username);
    const row: AccountRecord = {
      ...account,
      username,
      failedCount: account.failedCount ?? 0,
      lockedUntil: account.lockedUntil ?? null,
      lastSignInAt: account.lastSignInAt ?? null,
      id: this.s.nextAccountId++,
    };
    this.s.accounts.push(clone(row));
    return row;
  }

  async update(id: number, patch: AccountPatch): Promise<boolean> {
    const row = this.s.accounts.find((a) => a.id === id);
    if (!row) return false;
    const defined = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
    Object.assign(row, clone(defined));
    return true;
  }

  async delete(id: number): Promise<boolean> {
    const before = this.s.accounts.length;
    this.s.accounts = this.s.accounts.filter((a) => a.id !== id);
    this.s.sessions = this.s.sessions.filter((x) => x.accountId !== id); // the foreign key cascades
    return this.s.accounts.length < before;
  }

  async insertSession(session: NewSession): Promise<SessionRecord> {
    if (!this.s.accounts.some((a) => a.id === session.accountId)) throw new SessionInsertError("The account does not exist");
    if (this.s.sessions.some((x) => x.tokenHash === session.tokenHash)) throw new SessionInsertError("The token digest is already stored");
    const row: SessionRecord = { ...session, id: this.s.nextSessionId++ };
    this.s.sessions.push(clone(row));
    return row;
  }

  async findSessionByHash(tokenHash: string): Promise<SessionRecord | undefined> {
    return clone(this.s.sessions.find((x) => x.tokenHash === tokenHash));
  }

  async touchSession(id: number, lastSeenAt: Date): Promise<boolean> {
    const row = this.s.sessions.find((x) => x.id === id);
    if (!row) return false;
    if (lastSeenAt.getTime() > row.lastSeenAt.getTime()) row.lastSeenAt = new Date(lastSeenAt);
    return true;
  }

  async deleteSession(id: number): Promise<boolean> {
    const before = this.s.sessions.length;
    this.s.sessions = this.s.sessions.filter((x) => x.id !== id);
    return this.s.sessions.length < before;
  }

  async deleteSessionsOf(accountId: number, exceptSessionId?: number): Promise<number> {
    const before = this.s.sessions.length;
    this.s.sessions = this.s.sessions.filter((x) => x.accountId !== accountId || x.id === exceptSessionId);
    return before - this.s.sessions.length;
  }

  async deleteExpired(now: Date): Promise<number> {
    const idleBefore = now.getTime() - IDLE_TIMEOUT_MS;
    const before = this.s.sessions.length;
    this.s.sessions = this.s.sessions.filter(
      (x) => !(x.absoluteExpiresAt.getTime() < now.getTime() || x.lastSeenAt.getTime() < idleBefore),
    );
    return before - this.s.sessions.length;
  }

  async appendAudit(entries: readonly ConfigAuditEntry[]): Promise<void> {
    for (const e of entries) {
      this.s.audit.push(clone({
        ...e,
        id: this.s.nextAuditId++,
        actorAccountId: e.actorAccountId ?? null,
        oldValue: e.oldValue ?? null,
        newValue: e.newValue ?? null,
        remoteAddr: e.remoteAddr ?? null,
      }));
    }
  }
}
