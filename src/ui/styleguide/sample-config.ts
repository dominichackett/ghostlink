// Sample data for the style guide. It is local to the style guide and does not read the Seed File or the active
// configuration, so a configuration change never alters the reference page (ghostlink-admin-maps Req 13.16).
import type { SystemConfig } from "../../../config/config-schema";

export const SAMPLE_CONFIG = {
  vehicleClasses: {
    DUMP_TRUCK: { kind: "DUMP", nominalTons: 20, minTons: 5, maxTons: 30 },
    READY_MIX: { kind: "READY_MIX", nominalTons: 16 },
  },
  sites: {
    TAPANA_QTZ: { name: "Sample Quarry A", lat: 10.7117, lon: -61.2419 },
    MARACAS_LMS: { name: "Sample Quarry B", lat: 10.7081, lon: -61.4283 },
    BLOCK_PLANT: { name: "Sample Block Plant", lat: 10.6489, lon: -61.4012 },
    CONCRETE_PLANT_1: { name: "Sample Concrete Plant 1", lat: 10.6602, lon: -61.5115 },
    CONCRETE_PLANT_2: { name: "Sample Concrete Plant 2", lat: 10.5167, lon: -61.4123 },
    CONCRETE_PLANT_3: { name: "Sample Concrete Plant 3", lat: 10.2817, lon: -61.4574 },
    CONCRETE_PLANT_4: { name: "Sample Concrete Plant 4", lat: 10.6407, lon: -61.3951 },
    CONCRETE_PLANT_5: { name: "Sample Concrete Plant 5", lat: 10.5384, lon: -61.3004 },
  },
  loadingSites: {
    TAPANA_QTZ: { freeMinutes: 60, ratePerMinuteTTD: 5 },
    MARACAS_LMS: { freeMinutes: 60, ratePerMinuteTTD: 5 },
  },
} as const satisfies Pick<SystemConfig, "vehicleClasses" | "sites" | "loadingSites">;
