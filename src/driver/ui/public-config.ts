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

/**
 * The network copy when the request succeeds (and is cached), else the cached copy, else null. A server answer that
 * is not a valid config is ignored and the cache is used.
 */
export async function loadPublicConfig(deps: LoadConfigDeps): Promise<LoadedConfig | null> {
  let handle: unknown;
  const timeout = new Promise<never>((_, reject) => {
    handle = deps.timers.setTimeout(() => reject(new Error("timeout")), PUBLIC_CONFIG_TIMEOUT_MS);
  });
  try {
    const res = await Promise.race([deps.fetch(PUBLIC_CONFIG_PATH), timeout]);
    if (res.ok) {
      const body: unknown = await res.json();
      if (isPublicConfig(body)) {
        try {
          deps.storage.setItem(PUBLIC_CONFIG_CACHE_KEY, JSON.stringify(body));
        } catch {
          /* storage full or unavailable: the copy in memory is still used */
        }
        return { config: body, source: "network" };
      }
    }
  } catch {
    /* offline, unreachable or timed out: use the cache */
  } finally {
    deps.timers.clearTimeout(handle);
  }
  const cached = readCachedConfig(deps.storage);
  return cached ? { config: cached, source: "cache" } : null;
}
