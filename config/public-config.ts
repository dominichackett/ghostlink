// Public configuration shape served by `GET /api/config` and read by the Driver App and the Dashboard
// (Req 13.1, 13.13, 13.15). Shared by server and both apps. No side effects, no credentials.
import type { MapBounds, ResolvedConfig, ReturnReason, SystemConfig, UiConfig } from "./config-schema";

export type ConfigSource = "DATABASE" | "SNAPSHOT" | "SEED_FILE";

/** Where the served config came from and its version. Supplied by the ConfigService. */
export interface PublicConfigMeta {
  version: number;
  source: ConfigSource;
}

/**
 * Interim meta until the ConfigService and provider exist (tasks 5 and 7): version 0 from the seed file.
 */
export const INTERIM_PUBLIC_CONFIG_META: PublicConfigMeta = { version: 0, source: "SEED_FILE" };

export interface PublicConfig {
  version: number;
  source: ConfigSource;
  callSigns: Record<
    string,
    {
      vehicleClass: string;
      kind: "DUMP" | "READY_MIX" | null;
      nominalTons: number | null;
      minTons: number | null;
      maxTons: number | null;
      retired: boolean;
    }
  >;
  vehicleClasses: SystemConfig["vehicleClasses"];
  sites: SystemConfig["sites"];
  savedSites: SystemConfig["savedSites"];
  loadingSites: SystemConfig["loadingSites"];
  lowStockTons: SystemConfig["lowStockTons"];
  hydration: SystemConfig["hydration"];
  transport: SystemConfig["transport"];
  beacon: SystemConfig["beacon"];
  tickets: SystemConfig["tickets"];
  pour: { volumeToleranceM3: number; returnReasons: Array<ReturnReason & { retired: boolean }> };
  map: { bounds: MapBounds };
  operationalDayOffsetMinutes: number;
  ui: UiConfig;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

/**
 * Shape check for the blocks the Driver App reads. Blocks added later (version, savedSites, map and so on) are not
 * required, so a body cached by an older server still passes and is refreshed afterwards.
 */
export function isPublicConfig(v: unknown): v is PublicConfig {
  if (!isObj(v)) return false;
  const blocks = ["callSigns", "vehicleClasses", "sites", "transport", "beacon", "tickets", "pour", "ui"] as const;
  return blocks.every((k) => isObj(v[k])) && isObj((v.ui as Record<string, unknown>).statusLabels);
}

/**
 * Public subset of the System Configuration (Req 13.1, 13.13, 13.15, 15.14, 45.4, 48.3). It leaves out the Site Free
 * Time and rate, the database settings, the server settings other than the operational day offset, and every
 * credential. Retired call signs and return reasons stay in the body with their flag.
 */
export function toPublicConfig(cfg: ResolvedConfig | SystemConfig, meta: PublicConfigMeta): PublicConfig {
  const callSigns: PublicConfig["callSigns"] = Object.fromEntries(
    Object.entries(cfg.callSigns).map(([callSign, c]) => {
      const cls = cfg.vehicleClasses[c.vehicleClass];
      return [
        callSign,
        {
          vehicleClass: c.vehicleClass,
          kind: cls?.kind ?? null,
          nominalTons: c.nominalTons ?? cls?.nominalTons ?? null,
          minTons: cls?.minTons ?? null,
          maxTons: cls?.maxTons ?? null,
          retired: c.retired === true,
        },
      ];
    }),
  );
  return {
    version: meta.version,
    source: meta.source,
    callSigns,
    vehicleClasses: structuredClone(cfg.vehicleClasses),
    sites: structuredClone(cfg.sites),
    savedSites: structuredClone(cfg.savedSites),
    loadingSites: structuredClone(cfg.loadingSites),
    lowStockTons: structuredClone(cfg.lowStockTons),
    hydration: structuredClone(cfg.hydration),
    transport: structuredClone(cfg.transport),
    beacon: structuredClone(cfg.beacon),
    tickets: structuredClone(cfg.tickets),
    pour: {
      volumeToleranceM3: cfg.pour.volumeToleranceM3,
      returnReasons: cfg.pour.returnReasons.map((r) => ({ ...r, retired: r.retired === true })),
    },
    map: structuredClone(cfg.map),
    operationalDayOffsetMinutes: cfg.server.operationalDayOffsetMinutes,
    ui: structuredClone(cfg.ui),
  };
}
