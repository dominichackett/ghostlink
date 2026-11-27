// Config Client of the Dispatch Dashboard: holds the public configuration from `GET /api/config` and swaps it in one
// step when a newer Configuration Version is announced (ghostlink-admin-maps Req 13.5, 13.6, 13.13, 13.14).
// Framework-free, so Node tests drive it directly. The React context is in `ConfigProvider.tsx`.
import { isPublicConfig, type PublicConfig } from "../../../config/public-config";

export const CONFIG_PATH = "/api/config";
/** Retry interval after a failed fetch (Req 13.6). Not a product setting. */
export const CONFIG_RETRY_MS = 5000;

export type ConfigStatus = "loading" | "ready" | "error";

export interface ConfigState {
  status: ConfigStatus;
  /** The configuration held. Null until the first load succeeds. Kept across later failures. */
  config: PublicConfig | null;
}

export const INITIAL_CONFIG_STATE: ConfigState = Object.freeze({ status: "loading", config: null });

export type ConfigEvent = { type: "fetched"; config: PublicConfig } | { type: "failed" };

const versionOf = (c: PublicConfig): number => (typeof c.version === "number" ? c.version : 0);

/**
 * Pure transition of the store. A fetched configuration replaces the held one only when its version is greater, so the
 * held version never decreases. A failure keeps the held configuration and leaves `error` to a store that holds none.
 */
export function reduceConfig(state: ConfigState, event: ConfigEvent): ConfigState {
  if (event.type === "failed") {
    return state.config ? state : state.status === "error" ? state : { status: "error", config: null };
  }
  if (state.config && versionOf(event.config) <= versionOf(state.config)) {
    return state.status === "ready" ? state : { status: "ready", config: state.config };
  }
  return { status: "ready", config: event.config };
}

/**
 * The Configuration Version a sync message announces: the `config` message, or `configVersion` of the snapshot
 * (Req 13.3, 13.4). Null for any other message, and for a snapshot of an older server that carries none.
 */
export function announcedConfigVersion(message: { type?: unknown; version?: unknown; configVersion?: unknown }): number | null {
  const v = message.type === "config" ? message.version : message.type === "snapshot" ? message.configVersion : null;
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

export interface ConfigFetchResponse {
  ok: boolean;
  json(): Promise<unknown>;
}

export interface ConfigStoreDeps {
  /** Relative URLs only: the GhostLink server is the only host. */
  fetch: (url: string) => Promise<ConfigFetchResponse>;
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (handle: unknown) => void;
}

export const defaultConfigStoreDeps = (): ConfigStoreDeps => ({
  fetch: (url) => fetch(url, { cache: "no-store" }),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
});

export class ConfigStore {
  private state: ConfigState;
  private readonly listeners = new Set<() => void>();
  private retryHandle: unknown = null;
  private inFlight: Promise<void> | null = null;
  private again = false;
  private stopped = false;

  /** `initial` starts the store with a configuration already held, for tests and for server rendering. */
  constructor(
    private readonly deps: ConfigStoreDeps = defaultConfigStoreDeps(),
    initial?: PublicConfig,
  ) {
    this.state = initial ? { status: "ready", config: initial } : INITIAL_CONFIG_STATE;
  }

  getSnapshot = (): ConfigState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  /** Held Configuration Version, or -1 when nothing is held. */
  version(): number {
    return this.state.config ? versionOf(this.state.config) : -1;
  }

  /**
   * Fetches `/api/config` and swaps the held configuration once when the answer is valid and newer. A failure keeps the
   * held configuration and schedules a retry in 5 seconds. A call during a fetch runs one more fetch afterwards.
   */
  load(): Promise<void> {
    this.stopped = false;
    if (this.inFlight) {
      this.again = true;
      return this.inFlight;
    }
    this.clearRetry();
    this.inFlight = this.fetchOnce().finally(() => {
      this.inFlight = null;
      if (this.again && !this.stopped) {
        this.again = false;
        void this.load();
      }
    });
    return this.inFlight;
  }

  /**
   * A version announced by the sync connection, in the snapshot's `configVersion` or a `config` message. Versions less
   * than or equal to the held one are ignored (Req 13.5). A greater one, or any version while nothing is held, loads.
   */
  applyVersion(version: number): void {
    if (typeof version !== "number" || !Number.isFinite(version)) return;
    if (this.state.config && version <= this.version()) return;
    void this.load();
  }

  /** Cancels the retry timer, for example when the page unmounts. A later `load()` starts the store again. */
  stop(): void {
    this.stopped = true;
    this.clearRetry();
  }

  private async fetchOnce(): Promise<void> {
    try {
      const res = await this.deps.fetch(CONFIG_PATH);
      const body: unknown = res.ok ? await res.json() : null;
      if (!isPublicConfig(body)) throw new Error("The configuration answer is not valid.");
      this.dispatch({ type: "fetched", config: body });
    } catch {
      this.dispatch({ type: "failed" });
      this.scheduleRetry();
    }
  }

  private dispatch(event: ConfigEvent): void {
    const next = reduceConfig(this.state, event);
    if (next === this.state) return;
    this.state = next;
    for (const l of [...this.listeners]) l();
  }

  private scheduleRetry(): void {
    if (this.stopped || this.retryHandle !== null) return;
    this.retryHandle = this.deps.setTimeout(() => {
      this.retryHandle = null;
      void this.load();
    }, CONFIG_RETRY_MS);
  }

  private clearRetry(): void {
    if (this.retryHandle !== null) this.deps.clearTimeout(this.retryHandle);
    this.retryHandle = null;
  }
}
