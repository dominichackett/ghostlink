// ConfigProvider: holds the active validated configuration and swaps it atomically (ghostlink-admin-maps, Req 3).
// The configuration comes from one of three sources, in this order of preference:
//   DATABASE   activated by the container after MySQL connects, and after every committed change (Req 3.1, 3.2)
//   SNAPSHOT   the Last Known Configuration Snapshot, used at start (Req 3.4)
//   SEED_FILE  `config/system-config.ts`, used at start when there is no valid snapshot (Req 3.4)
// There is no file watcher: after the database is seeded, edits to the Seed File change nothing (Req 1.8, 2.5).
import { validateConfig, type ResolvedConfig, type SystemConfig } from "../../config/config-schema";
import type { ConfigSource } from "../../config/public-config";
import type { ConfigEventSink } from "./config/config-service";
import { seedConfig, type SeedResult } from "./config/config-seed";
import { defaultSnapshotPath, readSnapshot, writeSnapshot } from "./config/config-snapshot";

export type { ConfigSource };

export interface ConfigEvent {
  level: "info" | "error";
  type: "CONFIG_ACTIVATED" | "CONFIG_RELOAD_FAILED" | "CONFIG_SNAPSHOT_FAILED";
  message: string;
  details?: unknown;
}

/** What the provider remembers of its last failed activation, for the Settings Area and `GET /api/admin/config` (Req 3.3). */
export interface ConfigFailure {
  at: Date;
  message: string;
  errors: string[];
}

export interface ConfigChange {
  version: number;
  source: ConfigSource;
}

export interface DatabaseLoad {
  config: SystemConfig;
  version: number;
  /** `cfg_meta.haul_unit_cutover_at`, read with the load (haul-cubic-yards Req 2.5, 9.2). */
  haulUnitCutoverAt?: number;
}

export interface ConfigProviderOptions {
  /**
   * Replaces the Seed File: returns the seed configuration. For tests, and for any caller that has its own seed.
   * Without it the provider reads the Seed File through `config-seed.ts`.
   */
  loader?: () => Promise<SystemConfig>;
  /** Receives event_log entries. Failures here never break config handling. */
  onEvent?: (event: ConfigEvent) => void | Promise<void>;
  /**
   * Snapshot file path. `null` turns the snapshot off. Default: `GHOSTLINK_CONFIG_SNAPSHOT` or
   * `.cache/config-snapshot.json`, except that a custom `loader` turns the snapshot off unless this is set, so a test
   * never reads or overwrites the snapshot of a real run.
   */
  snapshotPath?: string | null;
}

export class ConfigProvider {
  private current: ResolvedConfig | undefined;
  private currentVersion = 0;
  private currentSource: ConfigSource | undefined;
  private failure: ConfigFailure | undefined;
  /** Last cutover time read from the database. Kept so a later DATABASE activation (an Admin API commit) keeps it. */
  private haulUnitCutoverAt: number | undefined;
  private databaseSource: (() => Promise<DatabaseLoad | undefined>) | undefined;
  private readonly listeners = new Set<(change: ConfigChange) => void>();
  private snapshotChain: Promise<void> = Promise.resolve();
  private readonly snapshotPath: string | null;
  private readonly loader?: () => Promise<SystemConfig>;
  private readonly onEvent?: ConfigProviderOptions["onEvent"];

  constructor(opts: ConfigProviderOptions = {}) {
    this.loader = opts.loader;
    this.onEvent = opts.onEvent;
    this.snapshotPath =
      opts.snapshotPath !== undefined ? opts.snapshotPath : opts.loader ? null : defaultSnapshotPath();
  }

  /**
   * Activates the Last Known Configuration Snapshot, or the Seed File when the snapshot is missing or invalid (Req 3.4).
   * Needs no database. Throws only when neither source is usable. The Bootstrap Settings (`db`) always come from the Seed
   * File, so a restart picks up an edited pool size even when the snapshot is used (Req 2.1).
   */
  async start(): Promise<ResolvedConfig> {
    if (this.snapshotPath) {
      const snap = await readSnapshot(this.snapshotPath);
      if (snap.ok) {
        const seed = await this.loadSeed();
        const config = seed.ok ? { ...stripDerived(snap.config), db: seed.config.db } : stripDerived(snap.config);
        if (await this.activate(config, snap.version, "SNAPSHOT")) return this.get();
      } else if (snap.reason === "INVALID") {
        await this.emit({
          level: "error", type: "CONFIG_RELOAD_FAILED",
          message: `The configuration snapshot is unusable and was skipped: ${snap.errors.join("; ")}`,
          details: { source: "SNAPSHOT", errors: snap.errors },
        });
      }
    }
    const seed = await this.loadSeed();
    if (!seed.ok) throw new Error(`Invalid system configuration: ${seed.errors.join("; ")}`);
    if (!(await this.activate(seed.config, 0, "SEED_FILE"))) {
      throw new Error(`Invalid system configuration: ${this.failure?.errors.join("; ") ?? "unknown error"}`);
    }
    return this.get();
  }

  /** Returns the active config. Called per frame by the agent. */
  get(): ResolvedConfig {
    if (!this.current) throw new Error("ConfigProvider not started");
    return this.current;
  }

  /** Configuration Version of the active config. 0 until a database configuration is active (the snapshot carries its own). */
  version(): number {
    return this.currentVersion;
  }

  /** Origin of the active config, or undefined before `start()`. */
  source(): ConfigSource | undefined {
    return this.currentSource;
  }

  /** The last failed activation, cleared by the next successful one. */
  lastFailure(): ConfigFailure | undefined {
    return this.failure;
  }

  /** Called after every successful activation, once the swap is done. Returns the unsubscribe function. */
  subscribe(listener: (change: ConfigChange) => void): () => void {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  /**
   * Validates `config` and, when valid, replaces the active configuration in one assignment (Req 3.1, 3.2). An invalid
   * candidate changes nothing: the previous config stays active, `lastFailure()` is set and `CONFIG_RELOAD_FAILED` is
   * recorded (Req 3.3). A database activation older than the active database version is ignored, so two commits that
   * finish out of order cannot move the system back. Returns whether the candidate became active.
   *
   * A database activation also writes the snapshot. A snapshot or Seed File activation does not: version 0 would pin
   * the Seed File of a database that was never seeded, and a restart would then ignore later edits of that file.
   */
  async activate(
    config: SystemConfig, version: number, source: ConfigSource, haulUnitCutoverAt?: number,
  ): Promise<boolean> {
    let result: ReturnType<typeof validateConfig>;
    try {
      result = validateConfig(config);
    } catch (e) {
      result = { valid: false, errors: [`configuration cannot be validated: ${e instanceof Error ? e.message : String(e)}`] };
    }
    if (!result.valid) {
      await this.recordFailure(`Configuration from ${source} is invalid: ${result.errors.join("; ")}`, result.errors, source);
      return false;
    }
    if (source === "DATABASE" && this.currentSource === "DATABASE" && version < this.currentVersion) return false;

    // Only a DATABASE activation carries the cutover time. Seed File and snapshot leave it undefined (haul-cubic-yards Req 2.5).
    let resolved = result.config;
    if (source === "DATABASE") {
      if (haulUnitCutoverAt !== undefined) this.haulUnitCutoverAt = haulUnitCutoverAt;
      resolved = { ...resolved, derived: { ...resolved.derived, haulUnitCutoverAt: this.haulUnitCutoverAt } };
    }
    this.current = resolved; // atomic swap
    this.currentVersion = version;
    this.currentSource = source;
    this.failure = undefined;
    await this.emit({
      level: "info", type: "CONFIG_ACTIVATED", message: `System configuration activated from ${source}, version ${version}`,
      details: { source, version },
    });
    for (const l of [...this.listeners]) {
      try {
        l({ version, source });
      } catch {
        // A subscriber failure never affects the swap or the other subscribers.
      }
    }
    if (source === "DATABASE") await this.persistSnapshot(resolved, version);
    return true;
  }

  /** Records a failure to produce a candidate at all (for example stored rows that fail to assemble). Keeps the active config. */
  async recordFailure(message: string, errors: string[], source?: ConfigSource): Promise<void> {
    this.failure = { at: new Date(), message, errors };
    await this.emit({ level: "error", type: "CONFIG_RELOAD_FAILED", message, details: { source, errors } });
  }

  /** The container sets this so `reload()` can read the database again. It returns undefined when the database cannot be read. */
  setDatabaseSource(load: (() => Promise<DatabaseLoad | undefined>) | undefined): void {
    this.databaseSource = load;
  }

  /**
   * Reads the current source again and activates the result. With a database source set and a database configuration
   * active, that is the database. Otherwise it is the Seed File, and only while the Seed File is the active source (a
   * snapshot or database configuration is never replaced by the file). On failure the previous config stays active.
   * Returns true on success.
   */
  async reload(): Promise<boolean> {
    if (this.databaseSource && this.currentSource === "DATABASE") {
      try {
        const loaded = await this.databaseSource();
        if (!loaded) return false;
        return await this.activate(loaded.config, loaded.version, "DATABASE", loaded.haulUnitCutoverAt);
      } catch (e) {
        await this.recordFailure(`Reloading from the database failed: ${e instanceof Error ? e.message : String(e)}`, [String(e)], "DATABASE");
        return false;
      }
    }
    if (this.currentSource !== undefined && this.currentSource !== "SEED_FILE") return false;
    const seed = await this.loadSeed();
    if (!seed.ok) {
      await this.recordFailure(`Seed File is invalid: ${seed.errors.join("; ")}`, seed.errors, "SEED_FILE");
      return false;
    }
    return this.activate(seed.config, 0, "SEED_FILE");
  }

  /**
   * Returns the validated Seed File configuration: the `loader` when there is one, otherwise `config-seed.ts`. This is the
   * `seedSource` of `ConfigService`, so first-run seeding and the start-up fallback read the same thing.
   */
  async loadSeed(logEvent?: ConfigEventSink): Promise<SeedResult> {
    if (!this.loader) return seedConfig(logEvent);
    try {
      const raw = structuredClone(await this.loader());
      const v = validateConfig(raw);
      return v.valid ? { ok: true, config: raw } : { ok: false, errors: v.errors };
    } catch (e) {
      return { ok: false, errors: [`Failed to load config: ${e instanceof Error ? e.message : String(e)}`] };
    }
  }

  /** Resolves when every snapshot write queued so far has finished. */
  flush(): Promise<void> {
    return this.snapshotChain;
  }

  stop(): void {
    this.listeners.clear();
  }

  private persistSnapshot(config: ResolvedConfig, version: number): Promise<void> {
    const file = this.snapshotPath;
    if (!file) return Promise.resolve();
    // One write at a time and in activation order, so an older version never lands after a newer one.
    this.snapshotChain = this.snapshotChain.then(async () => {
      try {
        await writeSnapshot(file, { version, config });
      } catch (e) {
        await this.emit({
          level: "error", type: "CONFIG_SNAPSHOT_FAILED",
          message: `Writing the configuration snapshot failed: ${e instanceof Error ? e.message : String(e)}. The previous snapshot is kept.`,
          details: { version, file },
        });
      }
    });
    return this.snapshotChain;
  }

  private async emit(event: ConfigEvent): Promise<void> {
    try {
      await this.onEvent?.(event);
    } catch {
      // The event_log write must not affect config handling.
    }
  }
}

function stripDerived(config: ResolvedConfig | SystemConfig): SystemConfig {
  const { derived: _derived, ...rest } = config as ResolvedConfig;
  return rest as SystemConfig;
}

export interface MysqlEnv {
  host: string;
  port: number;
  user: string;
  password: string;
}

/** MySQL connection settings come only from environment variables (Req 13.10, 14.10). */
export function readMysqlEnv(env: Record<string, string | undefined> = process.env): MysqlEnv {
  const missing = ["MYSQL_HOST", "MYSQL_USER", "MYSQL_PASSWORD"].filter((k) => !env[k]);
  if (missing.length > 0) throw new Error(`Missing environment variables: ${missing.join(", ")}`);
  const port = env.MYSQL_PORT ? Number(env.MYSQL_PORT) : 3306;
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("MYSQL_PORT is invalid");
  return { host: env.MYSQL_HOST!, port, user: env.MYSQL_USER!, password: env.MYSQL_PASSWORD! };
}
