import { watch, type FSWatcher } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { validateConfig, type ResolvedConfig, type SystemConfig } from "../../config/config-schema";

export interface ConfigEvent {
  level: "info" | "error";
  type: "CONFIG_LOADED" | "CONFIG_RELOADED" | "CONFIG_RELOAD_FAILED";
  message: string;
  details?: unknown;
}

export interface ConfigProviderOptions {
  /** Path to the config module. Defaults to `<cwd>/config/system-config.ts`. */
  filePath?: string;
  /** Receives event_log entries. Failures here never break config handling. */
  onEvent?: (event: ConfigEvent) => void | Promise<void>;
  debounceMs?: number;
  /** Override module loading (tests). Must bypass any module cache. */
  loader?: (filePath: string) => Promise<SystemConfig>;
}

async function defaultLoader(filePath: string): Promise<SystemConfig> {
  const url = `${pathToFileURL(filePath).href}?t=${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const mod = await import(/* @vite-ignore */ /* webpackIgnore: true */ /* turbopackIgnore: true */ url);
  return (mod.systemConfig ?? mod.default) as SystemConfig;
}

export class ConfigProvider {
  private current: ResolvedConfig | undefined;
  private watcher: FSWatcher | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private readonly filePath: string;
  private readonly debounceMs: number;
  private readonly loader: (filePath: string) => Promise<SystemConfig>;
  private readonly onEvent?: ConfigProviderOptions["onEvent"];

  constructor(opts: ConfigProviderOptions = {}) {
    this.filePath = path.resolve(opts.filePath ?? path.join(process.cwd(), "config", "system-config.ts"));
    this.debounceMs = opts.debounceMs ?? 250;
    this.loader = opts.loader ?? defaultLoader;
    this.onEvent = opts.onEvent;
  }

  /** Loads and validates the config, then starts watching. Throws if the first load is invalid. */
  async start(): Promise<ResolvedConfig> {
    const result = await this.tryLoad();
    if (!result.ok) {
      await this.emit({ level: "error", type: "CONFIG_RELOAD_FAILED", message: result.error, details: result.errors });
      throw new Error(`Invalid system configuration: ${result.error}`);
    }
    this.current = result.config;
    await this.emit({ level: "info", type: "CONFIG_LOADED", message: "System configuration loaded" });
    this.watch();
    return result.config;
  }

  /** Returns the active config. Called per frame by the agent. */
  get(): ResolvedConfig {
    if (!this.current) throw new Error("ConfigProvider not started");
    return this.current;
  }

  /** Reloads now. On failure the previous valid config stays active. Returns true on success. */
  async reload(): Promise<boolean> {
    const result = await this.tryLoad();
    if (!result.ok) {
      await this.emit({ level: "error", type: "CONFIG_RELOAD_FAILED", message: result.error, details: result.errors });
      return false;
    }
    this.current = result.config; // atomic swap
    await this.emit({ level: "info", type: "CONFIG_RELOADED", message: "System configuration reloaded" });
    return true;
  }

  stop(): void {
    this.watcher?.close();
    this.watcher = undefined;
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
  }

  private watch(): void {
    if (this.watcher) return;
    try {
      this.watcher = watch(this.filePath, () => {
        if (this.timer) clearTimeout(this.timer);
        this.timer = setTimeout(() => void this.reload(), this.debounceMs);
      });
      this.watcher.on("error", () => undefined);
    } catch (err) {
      void this.emit({
        level: "error",
        type: "CONFIG_RELOAD_FAILED",
        message: `Cannot watch config file: ${String(err)}`,
      });
    }
  }

  private async tryLoad(): Promise<
    { ok: true; config: ResolvedConfig } | { ok: false; error: string; errors: string[] }
  > {
    try {
      const raw = await this.loader(this.filePath);
      const v = validateConfig(raw);
      if (!v.valid) return { ok: false, error: v.errors.join("; "), errors: v.errors };
      return { ok: true, config: v.config };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return { ok: false, error: `Failed to load config: ${msg}`, errors: [msg] };
    }
  }

  private async emit(event: ConfigEvent): Promise<void> {
    try {
      await this.onEvent?.(event);
    } catch {
      // The event_log write must not affect config handling.
    }
  }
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
