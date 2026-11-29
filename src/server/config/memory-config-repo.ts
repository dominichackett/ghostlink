// In-memory ConfigRepo for tests and for code that runs without MySQL (ghostlink-admin-maps, Req 1.5, 4.4, 4.6).
// A transaction works on a copy and replaces the state only when it resolves, so a throw rolls everything back.
// Transactions run one at a time, which gives the same serialisation the MySQL repo gets from the cfg_meta lock.
import type { ConfigRows } from "./config-rows";
import {
  applyDiff,
  isEmptyDiff,
  parseReasonCode,
  referenceKeysFor,
  type ConfigAuditEntry,
  type ConfigAuditRow,
  type ConfigMeta,
  type ConfigRepo,
  type ConfigRepoOptions,
  type ConfigRepoTransaction,
  type ConfigRowsDiff,
  type ReferenceCounts,
  type ReferenceKind,
} from "./config-repo";

/** A row of an operational table that refers to configuration. Tests add these; the real tables are not modelled. */
export interface MemoryReference {
  /** Operational table name, for example `trucks` or `pour_records`. */
  table: string;
  callSign?: string;
  reasonCode?: number;
  vehicleClass?: string;
  /** Marks work in progress: an open ticket, an ACTIVE hydration timer or an open load, depending on `table`. */
  open?: boolean;
}

interface State {
  rows: ConfigRows | undefined;
  version: number;
  seeded: boolean;
  versionUpdatedAt: Date | null;
  audit: ConfigAuditRow[];
  nextAuditId: number;
}

const clone = <T>(v: T): T => structuredClone(v);

export class MemoryConfigRepo implements ConfigRepo {
  private state: State = {
    rows: undefined, version: 0, seeded: false, versionUpdatedAt: null, audit: [], nextAuditId: 1,
  };
  private references: MemoryReference[] = [];
  private haulUnitCutoverAt: number | undefined = undefined;
  private tail: Promise<void> = Promise.resolve();
  private readonly now: () => Date;

  constructor(opts: ConfigRepoOptions = {}) {
    this.now = opts.now ?? (() => new Date());
  }

  /** Test hook: records a row of an operational table that refers to a call sign, return reason or vehicle class. */
  addReference(ref: MemoryReference): void {
    this.references.push({ ...ref });
  }

  async readMeta(): Promise<ConfigMeta> {
    return metaOf(this.state);
  }

  /** Test hook: sets the Haul Unit Cutover Time as migration 0005 would (haul-cubic-yards Req 2.5). */
  setHaulUnitCutoverAt(at: number): void {
    this.haulUnitCutoverAt = at;
  }

  async readHaulUnitCutoverAt(): Promise<number | undefined> {
    return this.haulUnitCutoverAt;
  }

  async readRows(): Promise<ConfigRows | undefined> {
    return clone(this.state.rows);
  }

  async readAudit(): Promise<ConfigAuditRow[]> {
    return clone(this.state.audit);
  }

  async transaction<T>(fn: (tx: ConfigRepoTransaction) => Promise<T>): Promise<T> {
    const previous = this.tail;
    let release!: () => void;
    this.tail = new Promise<void>((resolve) => { release = resolve; });
    await previous;
    try {
      const work = clone(this.state);
      const value = await fn(new MemoryTransaction(work, this.references, this.now));
      this.state = work; // commit
      return value;
    } finally {
      release();
    }
  }
}

const metaOf = (s: State): ConfigMeta => ({ version: s.version, seeded: s.seeded, updatedAt: clone(s.versionUpdatedAt) });

class MemoryTransaction implements ConfigRepoTransaction {
  constructor(
    private readonly s: State,
    private readonly references: readonly MemoryReference[],
    private readonly now: () => Date,
  ) {}

  async lockMeta(): Promise<ConfigMeta> {
    return metaOf(this.s); // the whole transaction already holds the repo
  }

  async readRows(): Promise<ConfigRows | undefined> {
    return clone(this.s.rows);
  }

  async writeRows(diff: ConfigRowsDiff): Promise<void> {
    if (isEmptyDiff(diff)) return;
    this.s.rows = applyDiff(this.s.rows, clone(diff), this.now());
  }

  async appendAudit(entries: readonly ConfigAuditEntry[]): Promise<void> {
    for (const e of entries) {
      this.s.audit.push({
        ...clone(e),
        id: this.s.nextAuditId++,
        actorAccountId: e.actorAccountId ?? null,
        oldValue: clone(e.oldValue ?? null),
        newValue: clone(e.newValue ?? null),
        remoteAddr: e.remoteAddr ?? null,
      });
    }
  }

  async setVersion(version: number): Promise<void> {
    if (!Number.isInteger(version) || version < 0) throw new RangeError(`Configuration Version ${version} is not a whole number from 0`);
    this.s.version = version;
    this.s.versionUpdatedAt = this.now();
  }

  async markSeeded(): Promise<void> {
    this.s.seeded = true;
  }

  async countReferences(kind: ReferenceKind, key: string): Promise<ReferenceCounts> {
    const counts: Record<string, number> = Object.fromEntries(referenceKeysFor(kind).map((k) => [k, 0]));
    const bump = (k: string): void => { counts[k] = (counts[k] ?? 0) + 1; };
    const refs = this.references;

    if (kind === "CALL_SIGN") {
      for (const r of refs) if (r.callSign === key && r.table in counts) bump(r.table);
    } else if (kind === "RETURN_REASON") {
      const code = parseReasonCode(key);
      for (const r of refs) if (r.reasonCode === code && r.table in counts) bump(r.table);
    } else if (kind === "VEHICLE_CLASS") {
      for (const r of refs) if (r.vehicleClass === key && r.table === "trucks") bump("trucks");
      counts["cfg_call_signs"] = (this.s.rows?.callSigns ?? []).filter((c) => c.vehicleClass === key).length;
    } else {
      for (const r of refs) {
        if (r.callSign !== key || !r.open) continue;
        if (r.table === "tickets") bump("open_tickets");
        else if (r.table === "hydration_timers") bump("active_hydration_timers");
        else if (r.table === "trucks") bump("open_loads");
      }
    }
    return counts;
  }
}
