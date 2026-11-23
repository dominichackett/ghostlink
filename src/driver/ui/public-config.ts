// Public configuration for the Driver App: fetched from `/api/config` (relative URL) and cached in localStorage so
// the app starts offline on the LAN (Req 13.13, 15.14, 35.18, 45.4, 48.3). No React.

import type { ReturnReason, SystemConfig, UiConfig } from "../../../config/config-schema";
import type { TimerApi } from "../beacon-scheduler";
import type { VehicleKind } from "../button-set";
import type { KeyValueStorage } from "../session-store";

export const PUBLIC_CONFIG_PATH = "/api/config";
export const PUBLIC_CONFIG_CACHE_KEY = "ghostlink_public_config";
/** How long the config request may take before the cached copy is used. Not a product setting. */
export const PUBLIC_CONFIG_TIMEOUT_MS = 5000;

/** The subset of the System Configuration that `GET /api/config` serves. */
export interface PublicConfig {
  callSigns: Record<
    string,
    {
      vehicleClass: string;
      kind: VehicleKind | null;
      nominalTons: number | null;
      minTons: number | null;
      maxTons: number | null;
    }
  >;
  vehicleClasses: SystemConfig["vehicleClasses"];
  sites: SystemConfig["sites"];
  transport: SystemConfig["transport"];
  beacon: SystemConfig["beacon"];
  tickets: SystemConfig["tickets"];
  pour: { volumeToleranceM3: number; returnReasons: ReturnReason[] };
  ui: UiConfig;
}

export interface ConfigResponseLike {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}

export interface LoadedConfig {
  config: PublicConfig;
  source: "network" | "cache";
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

/** Shape check for the blocks the Driver App reads. */
export function isPublicConfig(v: unknown): v is PublicConfig {
  if (!isObj(v)) return false;
  const blocks = ["callSigns", "vehicleClasses", "sites", "transport", "beacon", "tickets", "pour", "ui"] as const;
  return blocks.every((k) => isObj(v[k])) && isObj((v.ui as Record<string, unknown>).statusLabels);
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
