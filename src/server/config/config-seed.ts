// The ONLY module that imports the Seed File `config/system-config` (ghostlink-admin-maps, Req 1.5, 1.6, 2.1, 2.2).
// Everything else gets the Seed File through `seedConfig()` (first-run seeding) or `bootstrapSettings()` (the `db` block).
// An ESLint rule (task 9.6) and a test (task 9.5) keep other modules from importing it.
import { validateConfig, type SystemConfig } from "../../../config/config-schema";
import { systemConfig } from "../../../config/system-config";
import type { ConfigEventSink } from "./config-service";

/** Bootstrap Settings: the `db` block the server needs before MySQL is reachable. Read at every start (Req 2.1). */
export function bootstrapSettings(): SystemConfig["db"] {
  return structuredClone((systemConfig as SystemConfig).db);
}

/**
 * Theme times of the Seed File, for the root layout when the services are not available, for example during
 * `next build` (ghostlink-admin-maps Req 13.9). Never used while a configuration is active.
 */
export function bootstrapTheme(): { sunriseLocal: string; sunsetLocal: string } {
  const { sunriseLocal, sunsetLocal } = (systemConfig as SystemConfig).ui;
  return { sunriseLocal, sunsetLocal };
}

export type SeedResult =
  | { ok: true; config: SystemConfig }
  | { ok: false; errors: string[] };

/**
 * Validates the Seed File and returns a copy of it for seeding. An invalid Seed File gives no config and a
 * `CONFIG_SEED_FAILED` entry in `event_log` with the validation errors (Req 1.6), so a bad file never partially seeds.
 * An event sink failure never changes the result.
 */
export async function seedConfig(logEvent?: ConfigEventSink): Promise<SeedResult> {
  const seed = structuredClone(systemConfig as SystemConfig);
  const result = validateConfig(seed);
  if (result.valid) return { ok: true, config: seed };
  try {
    await logEvent?.({ kind: "CONFIG_SEED_FAILED", at: new Date(), detail: { errors: result.errors } });
  } catch {
    // The event_log write must not affect seeding.
  }
  return { ok: false, errors: result.errors };
}
