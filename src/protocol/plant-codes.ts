/**
 * Batching plants a Delivery Ticket may name (Req 31.1, 31.2). Plain data with no server imports, so the dashboard
 * form and the REST validation share it. The database enum in `src/server/db/schema.ts` is built from it.
 */
export const PLANT_CODES = [
  "CONCRETE_PLANT_1", "CONCRETE_PLANT_2", "CONCRETE_PLANT_3", "CONCRETE_PLANT_4", "CONCRETE_PLANT_5",
] as const;

export type ConcretePlantCode = (typeof PLANT_CODES)[number];
