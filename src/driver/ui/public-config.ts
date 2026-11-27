// Public configuration for the Driver App: fetched from `/api/config` (relative URL) and cached in localStorage so
// the app starts offline on the LAN (Req 13.13, 15.14, 35.18, 45.4, 48.3). No React.

import { isPublicConfig, type PublicConfig } from "../../../config/public-config";
import type { TimerApi } from "../beacon-scheduler";
import type { KeyValueStorage } from "../session-store";


// Re-exported so existing importers of this module keep working; the definitions live in config/public-config.ts.
export { isPublicConfig, type PublicConfig };

export const PUBLIC_CONFIG_PATH = "/api/config";
export const PUBLIC_CONFIG_CACHE_KEY = "ghostlink_public_config";
/** How long the config request may take before the cached copy is used. Not a product setting. */
export const PUBLIC_CONFIG_TIMEOUT_MS = 5000;

export interface ConfigResponseLike {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}

export interface LoadedConfig {
  config: PublicConfig;
  source: "network" | "cache";
}

export function readCachedConfig(storage: KeyValueStorage): PublicConfig | null {
  try {
    const raw = storage.getItem(PUBLIC_CONFIG_CACHE_KEY);
    if (!raw) return null;
    const v: unknown = JSON.parse(raw);
    return isPublicConfig(v) ? v : null;
  } catch {
    return null;
  }
}

export interface LoadConfigDeps {
  fetch: (url: string) => Promise<ConfigResponseLike>;
  storage: KeyValueStorage;
  timers: TimerApi;
}

function cacheConfig(storage: KeyValueStorage, config: PublicConfig): void {
  try {
    storage.setItem(PUBLIC_CONFIG_CACHE_KEY, JSON.stringify(config));
  } catch {
    /* storage full or unavailable: the copy in memory is still used */
  }
}

/** A valid config from the network, or null when the request fails, times out or the body is not a config. */
async function fetchNetworkConfig(deps: LoadConfigDeps): Promise<PublicConfig | null> {
  let handle: unknown;
  const timeout = new Promise<never>((_, reject) => {
    handle = deps.timers.setTimeout(() => reject(new Error("timeout")), PUBLIC_CONFIG_TIMEOUT_MS);
  });
  try {
    const res = await Promise.race([deps.fetch(PUBLIC_CONFIG_PATH), timeout]);
    if (res.ok) {
      const body: unknown = await res.json();
      if (isPublicConfig(body)) return body;
    }
  } catch {
    /* offline, unreachable or timed out */
  } finally {
    deps.timers.clearTimeout(handle);
  }
  return null;
}

/**
 * The network copy when the request succeeds (and is cached), else the cached copy, else null. A server answer that
 * is not a valid config is ignored and the cache is used.
 */
export async function loadPublicConfig(deps: LoadConfigDeps): Promise<LoadedConfig | null> {
  const fetched = await fetchNetworkConfig(deps);
  if (fetched) {
    cacheConfig(deps.storage, fetched);
    return { config: fetched, source: "network" };
  }
  const cached = readCachedConfig(deps.storage);
  return cached ? { config: cached, source: "cache" } : null;
}

export type RefreshResult =
  | { kind: "updated"; config: PublicConfig }
  /** The server holds the same version or an older one. */
  | { kind: "unchanged" }
  /** The request failed. The held configuration stays and the offline cache is not touched (Req 13.12). */
  | { kind: "unavailable" };

/** -1 when nothing is held. A config from a server that sends no version counts as version 0. */
const versionOf = (c: PublicConfig | null): number => (c ? (typeof c.version === "number" ? c.version : 0) : -1);

/**
 * Fetches the configuration and returns it only when its Configuration Version is greater than the held one, so a
 * stale answer never replaces a newer configuration (Req 13.5, 13.10). A failed fetch keeps what the app holds.
 * The cache is written only for a newer version.
 */
export async function refreshPublicConfig(deps: LoadConfigDeps & { held: PublicConfig | null }): Promise<RefreshResult> {
  const fetched = await fetchNetworkConfig(deps);
  if (!fetched) return { kind: "unavailable" };
  const incoming = typeof fetched.version === "number" ? fetched.version : 0;
  if (incoming > versionOf(deps.held)) {
    cacheConfig(deps.storage, fetched);
    return { kind: "updated", config: fetched };
  }
  return { kind: "unchanged" };
}