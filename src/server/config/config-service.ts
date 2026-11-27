// ConfigService: seeding, the change pipeline and the audit view (ghostlink-admin-maps, Req 1.5-1.8, 4.1-4.8, 4.11, 11.1).
// It owns the pipeline of the design's "Change pipeline" diagram. The pure parts live in config-changes.ts and
// reference-rules.ts, and the storage in ConfigRepo. It never imports the Seed File: seeding takes a `seedSource`.
//
// Order inside the change transaction: lock `cfg_meta`, compare the base version, build the Reference Op and run the
// reference rules and the Saved Pour Site checks, `applyChange`, `validateConfig`, then write rows, audit entries and the
// version. Reference counts are read in the same transaction as the write, so a reference created in between cannot
// slip past a delete. The reference rules run before validation because they refuse operations (for example adding a
// Protocol Site) with a more specific message than `validateConfig` would give.
import { SITE_CODES, validateConfig, type SystemConfig } from "../../../config/config-schema";
import type { NewEventLog } from "../db/agent-repo";
import type { Actor } from "./actor";
import { SYSTEM_ACTOR } from "./actor";
import {
  applyChange, ChangeError, entityValue, TABLE_PARTS,
  type ChangeErrorCode, type ChangeOp,
} from "./config-changes";
import {
  diffRows, isEmptyDiff, SINGLETON_PARTS,
  type ConfigAuditEntry, type ConfigAuditRow, type ConfigRepo, type ConfigRepoTransaction, type ReferenceCounts,
  type ReferenceKind,
} from "./config-repo";
import { isConnectionFailure } from "../ingest/radio-buffer";
import { ConfigRowsError, fromRows, toRows } from "./config-rows";
import {
  checkReferences, checkSavedSiteUnique, referenceKindFor,
  type ChangedField, type ReferenceOp, type ReferenceRefusal,
} from "./reference-rules";
import type { SeedResult } from "./config-seed";

/** Receives `event_log` entries. A failure of the sink never changes the outcome of a change or of seeding. */
export type ConfigEventSink = (event: NewEventLog) => unknown | Promise<unknown>;

/** A change plus the caller's confirmation of a warning, for example retiring a call sign that has open tickets (Req 5.10). */
export type ServiceChangeOp = ChangeOp & {
  /**
   * Set by the Admin API when the user confirmed the warning of an earlier `CONFIRM_REQUIRED` outcome. It is only a
   * consent flag: the reference counts are read again inside the transaction.
   */
  confirmed?: boolean;
};

/** One validation or change error in the shape of the Admin API's 422 body (design: `ValidationErrors`). */
export interface ConfigErrorItem {
  part: string;
  entity?: string;
  field: string;
  message: string;
}

/** HTTP-style status of each `ChangeError` code. The only place this mapping is written (design: Error Handling). */
export const CHANGE_ERROR_STATUS = {
  UNKNOWN_PART: 404,
  NOT_FOUND: 404,
  ALREADY_EXISTS: 409,
  UNSUPPORTED: 422,
  BAD_VALUE: 422,
} as const satisfies Record<ChangeErrorCode, 404 | 409 | 422>;

export type ChangeOutcome =
  | { ok: true; status: 200; version: number; changed: boolean; config: SystemConfig }
  | { ok: false; status: 409; kind: "CONFLICT"; message: string; currentVersion: number; lastActor: string | null; lastAt: string | null }
  | { ok: false; status: 422; kind: "INVALID"; message: string; errors: ConfigErrorItem[] }
  | { ok: false; status: 409 | 422; kind: "REFERENCE"; code: ReferenceRefusal; message: string; counts?: ReferenceCounts }
  /** The change is allowed after the user confirms. Send it again with `confirmed: true` (Req 5.10). */
  | { ok: false; status: 409; kind: "CONFIRM_REQUIRED"; message: string }
  | { ok: false; status: 404 | 409 | 422; kind: "CHANGE_ERROR"; code: ChangeErrorCode; message: string }
  | { ok: false; status: 400; kind: "BAD_REQUEST"; message: string }
  | { ok: false; status: 503; kind: "NOT_SEEDED" | "DATABASE_UNAVAILABLE"; message: string };

export type LoadResult =
  | { ok: true; config: SystemConfig; version: number; /** True when this call seeded the database. */ seeded: boolean }
  | { ok: false; status: 422 | 503; kind: "SEED_INVALID" | "STORED_INVALID" | "SEED_FAILED" | "DATABASE_UNAVAILABLE"; message: string; errors?: string[] };

export interface AuditFilter {
  part?: string;
  entity?: string;
  /** Admin Username, compared without case. */
  actor?: string;
  from?: Date;
  to?: Date;
  /** `nextCursor` of the previous page. */
  cursor?: number;
  /** 1 to 200. Default 50. */
  limit?: number;
}

export interface AuditPage {
  /** Newest first. */
  entries: ConfigAuditRow[];
  nextCursor: number | null;
}

export const AUDIT_PAGE_MAX = 200;
export const AUDIT_PAGE_DEFAULT = 50;

export interface ConfigServiceOptions {
  repo: ConfigRepo;
  /** The `db` block (Bootstrap Settings). It is not stored in the tables, so `fromRows` needs it. */
  bootstrap: SystemConfig["db"];
  /** Returns the validated Seed File config. Called only when the database is not seeded. See `seedConfig`. */
  seedSource?: () => Promise<SeedResult>;
  logEvent?: ConfigEventSink;
  /** Called after a change commits with the new config and version. A failure here never changes the outcome. */
  onCommit?: (config: SystemConfig, version: number) => void | Promise<void>;
  now?: () => Date;
}

/** True for a connection-level MySQL failure, including a closed pool. Classified in `isConnectionFailure`. */
export const isDatabaseUnavailable = isConnectionFailure;

const DB_DOWN_MESSAGE = "Configuration database is unavailable. Retry when MySQL is reachable.";
const NOT_SEEDED_MESSAGE = "Configuration database is not seeded yet. Retry when the server has finished starting.";

type Rec = Record<string, unknown>;
const isObj = (v: unknown): v is Rec => typeof v === "object" && v !== null && !Array.isArray(v);
const isProtocolSite = (key: string): boolean => (SITE_CODES as readonly string[]).includes(key);
const QUARRIES: readonly string[] = ["TAPANA_QTZ", "MARACAS_LMS"];

/** Splits a `validateConfig` message into its field path (the leading dotted token) and the whole text. */
function toErrorItem(op: ChangeOp, message: string): ConfigErrorItem {
  const field = /^[A-Za-z0-9_.[\]-]+/.exec(message)?.[0] ?? op.part;
  const item: ConfigErrorItem = { part: op.part, field, message };
  if (!(SINGLETON_PARTS as readonly string[]).includes(op.part)) item.entity = op.key;
  return item;
}

/**
 * Maps a change to the rules' stand-in type. A `sites` op on a key that is not a Protocol Site is a Saved Pour Site.
 * For an update, `changed` compares the stored entity with the submitted value: the permanent code, the kind, and the
 * vehicle class. A field the value leaves out is not counted as changed; validation reports a missing field.
 */
export function toReferenceOp(current: SystemConfig, op: ChangeOp): ReferenceOp | undefined {
  const { part, action, key } = op;
  const value = op.action === "create" || op.action === "update" ? op.value : undefined;
  const changed: ChangedField[] = [];
  const differs = (submitted: unknown, stored: unknown): boolean => submitted !== undefined && submitted !== stored;

  switch (part) {
    case "callSigns": {
      if (action === "update" && isObj(value)) {
        if (differs(value.callSign, key)) changed.push("code");
        if (differs(value.vehicleClass, current.callSigns[key]?.vehicleClass)) changed.push("vehicleClass");
      }
      return { part, action, key, changed };
    }
    case "vehicleClasses": {
      if (action === "update" && isObj(value) && differs(value.kind, current.vehicleClasses[key]?.kind)) changed.push("kind");
      return { part, action, key, changed };
    }
    case "sites": {
      const protocol = isProtocolSite(key);
      if (action === "update" && isObj(value)) {
        if (differs(value.code, key)) changed.push("code");
        const kind = !protocol ? "POUR_SITE" : QUARRIES.includes(key) ? "QUARRY" : "PLANT";
        if (differs(value.kind, kind)) changed.push("kind");
      }
      return { part: protocol ? "sites" : "savedSites", action, key, changed };
    }
    case "returnReasons": {
      if (action === "update" && isObj(value) && differs(value.code, Number(key))) changed.push("code");
      return { part, action, key, changed };
    }
    default:
      return undefined;
  }
}

export class ConfigService {
  private readonly repo: ConfigRepo;
  private readonly bootstrap: SystemConfig["db"];
  private readonly seedSource?: ConfigServiceOptions["seedSource"];
  private readonly logEvent?: ConfigEventSink;
  private readonly onCommit?: ConfigServiceOptions["onCommit"];
  private readonly now: () => Date;

  constructor(opts: ConfigServiceOptions) {
    this.repo = opts.repo;
    this.bootstrap = opts.bootstrap;
    this.seedSource = opts.seedSource;
    this.logEvent = opts.logEvent;
    this.onCommit = opts.onCommit;
    this.now = opts.now ?? (() => new Date());
  }

  private async log(kind: string, detail: unknown): Promise<void> {
    try {
      await this.logEvent?.({ kind, at: this.now(), detail });
    } catch {
      // The event_log write must not affect configuration handling.
    }
  }

  /** Assembles and validates the stored configuration. */
  private async readStored(): Promise<LoadResult> {
    const rows = await this.repo.readRows();
    const meta = await this.repo.readMeta();
    const bad = (errors: string[]): LoadResult => ({
      ok: false, status: 422, kind: "STORED_INVALID", errors,
      message: `Stored configuration is invalid: ${errors.join("; ")}. Fix the listed values in Settings or restore the rows.`,
    });
    if (rows === undefined) return bad(["configuration rows are missing although the database is marked as seeded"]);
    let config: SystemConfig;
    try {
      config = fromRows(rows, this.bootstrap);
    } catch (e) {
      if (e instanceof ConfigRowsError) return bad([e.message]);
      throw e;
    }
    const result = validateConfig(config);
    if (!result.valid) return bad(result.errors);
    return { ok: true, config, version: meta.version, seeded: false };
  }

  /**
   * Returns the stored configuration, seeding the database from the Seed File first when it is not seeded (Req 1.5).
   * Seeding is one transaction: rows, one audit entry with the actor `system`, version 1, and the seeded marker last. A
   * failure rolls everything back and leaves the marker unset, so the next call retries (Req 1.7). Calling it again after
   * a successful seeding changes nothing (Req 1.8).
   */
  async loadOrSeed(): Promise<LoadResult> {
    try {
      const meta = await this.repo.readMeta();
      if (meta.seeded) return await this.readStored();

      if (!this.seedSource) {
        return { ok: false, status: 503, kind: "SEED_FAILED", message: "No Seed File source is configured. Configure a seed source and restart the server." };
      }
      const seed = await this.seedSource();
      if (!seed.ok) {
        return {
          ok: false, status: 422, kind: "SEED_INVALID", errors: seed.errors,
          message: `Seed File is invalid: ${seed.errors.join("; ")}. Fix config/system-config.ts and restart the server.`,
        };
      }

      const at = this.now();
      const rows = toRows(seed.config);
      const didSeed = await this.repo.transaction(async (tx) => {
        const locked = await tx.lockMeta();
        if (locked.seeded) return false; // another process seeded first
        await tx.writeRows(diffRows(undefined, rows));
        await tx.appendAudit([{
          version: 1, part: "config", entityKey: "seed", action: "SEED",
          actorKind: SYSTEM_ACTOR.kind, actorAccountId: null, actorName: SYSTEM_ACTOR.username, at,
          oldValue: null, newValue: { source: "SEED_FILE" },
        }]);
        await tx.setVersion(1);
        await tx.markSeeded(); // last, so a crash before commit leaves the database unseeded
        return true;
      });
      const stored = await this.readStored();
      return stored.ok ? { ...stored, seeded: didSeed } : stored;
    } catch (e) {
      if (isDatabaseUnavailable(e)) return { ok: false, status: 503, kind: "DATABASE_UNAVAILABLE", message: DB_DOWN_MESSAGE };
      const message = e instanceof Error ? e.message : String(e);
      await this.log("CONFIG_SEED_FAILED", { error: message });
      return { ok: false, status: 503, kind: "SEED_FAILED", message: `Seeding the configuration failed and was rolled back: ${message}. It is retried at the next connection.` };
    }
  }

  /**
   * Applies one change (Req 4.1-4.8). Never throws for a rejected change: the outcome carries an HTTP-style status.
   * Rejections write nothing. Validation rejections are recorded as `CONFIG_CHANGE_REJECTED` (Req 4.11).
   */
  async change(op: ServiceChangeOp, actor: Actor, baseVersion: number): Promise<ChangeOutcome> {
    if (!Number.isInteger(baseVersion) || baseVersion < 0) {
      return { ok: false, status: 400, kind: "BAD_REQUEST", message: "Base configuration version must be a whole number from 0. Reload Settings and try again." };
    }
    let outcome: ChangeOutcome;
    try {
      outcome = await this.repo.transaction((tx) => this.changeInTx(tx, op, actor, baseVersion));
    } catch (e) {
      if (e instanceof ChangeError) {
        return { ok: false, status: CHANGE_ERROR_STATUS[e.code], kind: "CHANGE_ERROR", code: e.code, message: e.message };
      }
      if (isDatabaseUnavailable(e)) return { ok: false, status: 503, kind: "DATABASE_UNAVAILABLE", message: DB_DOWN_MESSAGE };
      throw e;
    }

    if (!outcome.ok && outcome.kind === "CONFLICT") {
      // The last actor is read after the transaction: the audit trail is append-only, so it cannot change under us.
      const last = await this.lastChange(outcome.currentVersion);
      outcome = { ...outcome, lastActor: last?.actorName ?? null, lastAt: last?.at.toISOString() ?? null };
    }
    if (!outcome.ok && outcome.kind === "INVALID") {
      await this.log("CONFIG_CHANGE_REJECTED", { actor: actor.username, part: op.part, key: op.key, errors: outcome.errors });
    }
    if (outcome.ok && outcome.changed) {
      try {
        await this.onCommit?.(outcome.config, outcome.version);
      } catch {
        // The change is committed. A subscriber failure must not turn it into an error.
      }
    }
    return outcome;
  }

  /** One attempt of the change transaction. It has no side effects outside `tx`, so the repo may run it again. */
  private async changeInTx(
    tx: ConfigRepoTransaction,
    op: ServiceChangeOp,
    actor: Actor,
    baseVersion: number,
  ): Promise<ChangeOutcome> {
    const meta = await tx.lockMeta();
    if (!meta.seeded) return { ok: false, status: 503, kind: "NOT_SEEDED", message: NOT_SEEDED_MESSAGE };
    if (baseVersion !== meta.version) {
      return {
        ok: false, status: 409, kind: "CONFLICT", currentVersion: meta.version, lastActor: null, lastAt: null,
        message: `Configuration is at version ${meta.version}, not ${baseVersion}. Reload Settings and apply the change again.`,
      };
    }

    const rows = await tx.readRows();
    if (rows === undefined) return { ok: false, status: 503, kind: "NOT_SEEDED", message: NOT_SEEDED_MESSAGE };
    const current = fromRows(rows, this.bootstrap);

    // Existence first, so a missing entity reports NOT_FOUND and not a reference refusal. Throws UNKNOWN_PART.
    const singleton = (SINGLETON_PARTS as readonly string[]).includes(op.part);
    if (!singleton && !(TABLE_PARTS as readonly string[]).includes(op.part)) {
      throw new ChangeError("UNKNOWN_PART", `Configuration part ${String(op.part)} does not exist.`);
    }
    if (!singleton) {
      if (typeof op.key !== "string") throw new ChangeError("BAD_VALUE", `${op.part}: the key must be a string.`);
      if (op.action !== "create" && entityValue(current, op.part, op.key) === null) {
        throw new ChangeError("NOT_FOUND", `${op.part} ${op.key} does not exist.`);
      }
    }

    // Reference rules (Req 5.10-5.13, 6.2, 6.3, 7.2, 7.5) with counts read in this transaction.
    const refOp = toReferenceOp(current, op);
    let confirm: string | undefined;
    if (refOp) {
      const kind = referenceKindFor(refOp);
      let counts: ReferenceCounts = {};
      if (kind !== undefined) {
        try {
          counts = await tx.countReferences(kind, refOp.key);
        } catch (e) {
          if (e instanceof RangeError) throw new ChangeError("BAD_VALUE", `${op.part} ${op.key}: ${e.message}.`);
          throw e;
        }
      }
      const referencing = refOp.part === "vehicleClasses"
        ? Object.entries(current.callSigns).filter(([, c]) => c.vehicleClass === refOp.key).map(([sign]) => sign)
        : [];
      const verdict = checkReferences(refOp, counts, referencing);
      if (!verdict.ok) {
        return { ok: false, status: verdict.status, kind: "REFERENCE", code: verdict.code, message: verdict.message, counts: verdict.counts };
      }
      confirm = verdict.confirm;

      // Req 6.4 and 6.5: code and name uniqueness for a new Saved Pour Site.
      if (refOp.part === "savedSites" && op.action === "create" && isObj(op.value) && typeof op.value.name === "string") {
        const unique = checkSavedSiteUnique(current, op.key, { name: op.value.name }, "create");
        if (!unique.ok) return { ok: false, status: unique.status, kind: "REFERENCE", code: unique.code, message: unique.message };
      }
    }

    const built = applyChange(current, op);
    if (!built.changed) return { ok: true, status: 200, version: meta.version, changed: false, config: current };

    const validation = validateConfig(built.candidate);
    if (!validation.valid) {
      const errors = validation.errors.map((m) => toErrorItem(op, m));
      return {
        ok: false, status: 422, kind: "INVALID", errors,
        message: `Change to ${op.part}${singleton ? "" : ` ${op.key}`} is invalid: ${validation.errors.join("; ")}. Correct the values and save again.`,
      };
    }
    if (confirm !== undefined && op.confirmed !== true) {
      return { ok: false, status: 409, kind: "CONFIRM_REQUIRED", message: confirm };
    }

    const version = meta.version + 1;
    const at = this.now();
    const diff = diffRows(rows, toRows(built.candidate));
    if (isEmptyDiff(diff)) return { ok: true, status: 200, version: meta.version, changed: false, config: current };
    await tx.writeRows(diff);
    const entries: ConfigAuditEntry[] = built.audit.map((a) => ({
      version, part: a.part, entityKey: a.entityKey, action: a.action,
      actorKind: actor.kind, actorAccountId: actor.accountId, actorName: actor.username,
      at, oldValue: a.oldValue, newValue: a.newValue, remoteAddr: actor.remoteAddr ?? null,
    }));
    await tx.appendAudit(entries);
    await tx.setVersion(version);
    return { ok: true, status: 200, version, changed: true, config: built.candidate };
  }

  /** The audit entry of the latest configuration change at `version`, for the conflict response. */
  private async lastChange(version: number): Promise<ConfigAuditRow | undefined> {
    const all = await this.repo.readAudit();
    const config = all.filter((r) => r.part !== "ACCOUNT" && r.part !== "AUTH");
    return [...config].reverse().find((r) => r.version === version) ?? config[config.length - 1];
  }

  /**
   * Reference counts for the Settings Area, one result per item, read in one transaction (Req 12.3). A connection
   * failure rejects; the caller maps it to 503.
   */
  async referenceCounts(items: ReadonlyArray<{ kind: ReferenceKind; key: string }>): Promise<ReferenceCounts[]> {
    return this.repo.transaction(async (tx) => {
      const out: ReferenceCounts[] = [];
      for (const item of items) out.push(await tx.countReferences(item.kind, item.key));
      return out;
    });
  }

  /** The audit view with filters and paging, newest first (Req 11.5). */
  async listAudit(filter: AuditFilter = {}): Promise<AuditPage> {
    const limit = Math.min(AUDIT_PAGE_MAX, Math.max(1, Math.trunc(filter.limit ?? AUDIT_PAGE_DEFAULT)));
    const actor = filter.actor?.toLowerCase();
    const rows = (await this.repo.readAudit())
      .filter((r) => filter.part === undefined || r.part === filter.part)
      .filter((r) => filter.entity === undefined || r.entityKey === filter.entity)
      .filter((r) => actor === undefined || r.actorName.toLowerCase() === actor)
      .filter((r) => filter.from === undefined || r.at >= filter.from)
      .filter((r) => filter.to === undefined || r.at <= filter.to)
      .filter((r) => filter.cursor === undefined || r.id < filter.cursor)
      .sort((a, b) => b.id - a.id);
    const entries = rows.slice(0, limit);
    return { entries, nextCursor: rows.length > limit ? entries[entries.length - 1].id : null };
  }
}
