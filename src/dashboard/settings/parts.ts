// Descriptor registry of the Settings Area (ghostlink-admin-maps Req 7.6, 7.7, 7.10, 10.2, design "parts.ts").
// One descriptor per Configuration Part: its id, whether it is a table or a form, its fields (input type, unit, range,
// step) and the field that is the permanent key. The generic `EntityTable`, `EntityDialog` and `SingletonForm` render from
// these, so no part has a screen of its own. Labels and hints are text and live in `src/copy/settings-parts.ts`.
// The ids are the part names of the Admin API (`/api/admin/config/{part}`). `tests/dashboard/settings-parts.test.ts`
// checks that they equal `CONFIG_PARTS` of the server.
import { PART_COPY } from "../../copy/settings-parts";
import { unitSymbol, type SettingsUnit } from "./units";

export type PartId =
  | "vehicleClasses" | "callSigns" | "sites" | "returnReasons"
  | "loadingSites" | "lowStock" | "hydration" | "transport" | "beacon" | "tickets" | "pour" | "statusLabels" | "theme" | "server" | "map";

export type FieldInput = "number" | "text" | "time" | "url" | "boolean" | "select";

export interface FieldDescriptor {
  /** Key of the field in the entity value the Admin API takes and returns. */
  key: string;
  input: FieldInput;
  unit?: SettingsUnit;
  /** Smallest and largest value the server accepts, shown as the range hint. Set only where `validateConfig` has the rule. */
  min?: number;
  max?: number;
  /**
   * Replaces `unit` when another field of the same entity has the given value. The vehicle class nominal field is shared
   * by DUMP and READY_MIX classes, and a READY_MIX class shows it in m³ with its stored value unchanged
   * (haul-cubic-yards Req 8.10, Decision 11). Resolve with `resolveUnit` before reading `unit`.
   */
  unitWhen?: { key: string; equals: string; unit: SettingsUnit };
  /**
   * Replaces `unit` when the vehicle class named by another field of the entity is of kind READY_MIX. The call sign nominal
   * field follows the kind of its class, so a ready-mix call sign shows m³ and a dump call sign yd³ (haul-cubic-yards Req
   * 8.10). It needs the kind of each class, which `resolveUnit` takes as `classKinds`. With none, the field keeps `unit`.
   */
  unitByClass?: { key: string; unit: SettingsUnit };
  /** Granularity of the stored value, in display units: 0.1 for cubic yards and m³, 0.01 for TTD. */
  step?: number;
  /** Longest text, for `text` fields. */
  maxLength?: number;
  /** Values of a `select`. A select with no `options` takes them from the live configuration (call sign classes). */
  options?: readonly string[];
  /** The server accepts the field left out (the nominal haul volume of a call sign). */
  optional?: boolean;
  /** Shown, never edited: the type of a site. */
  readOnly?: boolean;
}

export interface IdentityDescriptor {
  /** Field of the key in the entity: `name`, `callSign`, `code`. The key cannot change after creation (Req 5.1, 6.2, 7.1). */
  key: string;
  input: "text" | "number";
  /** Pattern of a new key, as the server checks it. */
  pattern?: RegExp;
  maxLength?: number;
  min?: number;
  max?: number;
}

export type TableAction = "add" | "edit" | "remove" | "retire";

export interface PartDescriptor {
  id: PartId;
  /** `table`: Add, Edit and Remove or Retire in dialogs. `form`: one form with Save and Revert (Req 10.3, 10.4). */
  kind: "table" | "form";
  fields: readonly FieldDescriptor[];
  /** Tables only. */
  identity?: IdentityDescriptor;
  actions?: readonly TableAction[];
  /**
   * A form over a fixed list of entities, one change each: the two quarries, the twelve plant and aggregate pairs, the
   * eight status keys. Absent for a table, and for a singleton form (hydration, map).
   */
  entityKeys?: readonly string[];
}

const PLANTS = ["BLOCK_PLANT", "CONCRETE_PLANT_1", "CONCRETE_PLANT_2", "CONCRETE_PLANT_3", "CONCRETE_PLANT_4", "CONCRETE_PLANT_5"] as const;
const AGGREGATES = ["QUARTZITE", "LIMESTONE"] as const;
const STATUS_KEYS = [
  "LOADED", "EN_ROUTE", "DUMPED_AT_HOPPER", "RETURNING", "ARRIVED_ON_SITE", "POUR_STARTED", "POUR_COMPLETE", "RETURNED_TO_PLANT",
] as const;

const tons = (key: string, extra: Partial<FieldDescriptor> = {}): FieldDescriptor =>
  ({ key, input: "number", unit: "t", min: 0, step: 0.1, ...extra });
const num = (key: string, unit: SettingsUnit, extra: Partial<FieldDescriptor> = {}): FieldDescriptor =>
  ({ key, input: "number", unit, ...extra });

export const PARTS: readonly PartDescriptor[] = [
  {
    id: "vehicleClasses", kind: "table", actions: ["add", "edit", "remove"],
    identity: { key: "name", input: "text" },
    fields: [
      { key: "kind", input: "select", options: ["DUMP", "READY_MIX"] },
      tons("nominalTons", { unitWhen: { key: "kind", equals: "READY_MIX", unit: "m³" } }), tons("minTons", { optional: true }), tons("maxTons", { optional: true }),
    ],
  },
  {
    id: "callSigns", kind: "table", actions: ["add", "edit", "remove", "retire"],
    identity: { key: "callSign", input: "text", pattern: /^[A-Z0-9-]{1,8}$/, maxLength: 8 },
    fields: [{ key: "vehicleClass", input: "select" }, tons("nominalTons", { optional: true, unitByClass: { key: "vehicleClass", unit: "m³" } })],
  },
  {
    id: "sites", kind: "table", actions: ["add", "edit", "remove"],
    identity: { key: "code", input: "text", pattern: /^[A-Z0-9_]{1,32}$/, maxLength: 32 },
    fields: [
      { key: "kind", input: "text", readOnly: true },
      { key: "name", input: "text", maxLength: 64 },
      num("lat", "deg", { min: -90, max: 90, step: 0.000001 }),
      num("lon", "deg", { min: -180, max: 180, step: 0.000001 }),
    ],
  },
  {
    id: "returnReasons", kind: "table", actions: ["add", "edit", "remove", "retire"],
    identity: { key: "code", input: "number", min: 1, max: 255 },
    fields: [{ key: "name", input: "text" }, { key: "label", input: "text", maxLength: 32 }],
  },
  {
    id: "loadingSites", kind: "form", entityKeys: ["TAPANA_QTZ", "MARACAS_LMS"],
    fields: [num("freeMinutes", "min", { min: 0 }), num("ratePerMinuteTTD", "TTD/min", { min: 0, step: 0.01 })],
  },
  {
    id: "lowStock", kind: "form", entityKeys: PLANTS.flatMap((p) => AGGREGATES.map((a) => `${p}|${a}`)),
    fields: [tons("tons")],
  },
  {
    id: "hydration", kind: "form",
    fields: [num("maxConcreteAgeMin", "min", { min: 0 }), num("warningThresholdMin", "min", { min: 0 })],
  },
  {
    id: "transport", kind: "form",
    fields: [
      num("reachabilityTimeoutMs", "ms"), num("internetSendTimeoutMs", "ms"),
      { key: "backendBaseUrl", input: "url", maxLength: 255 }, { key: "autoResendOutbox", input: "boolean" },
    ],
  },
  {
    id: "beacon", kind: "form",
    fields: [
      num("movingIntervalSec", "s"), num("stationaryIntervalSec", "s"), num("stationarySpeedKmh", "km/h"),
      num("vhfFloorSec", "s"), num("maxJitterSec", "s"), num("cadQuietPeriodMs", "ms"), num("staleAgeSec", "s"),
      num("maxGpsFixAgeSec", "s"), num("noContactTimeoutSec", "s"), num("positionRetentionDays", "days"),
    ],
  },
  {
    id: "tickets", kind: "form",
    fields: [
      num("retryIntervalSec", "s"), num("maxAttempts", "attempts"),
      num("notesMaxBytes", "bytes", { min: 0, max: 255 }), num("fragmentSizeBytes", "bytes", { min: 16, max: 248 }),
      num("maxDownlinkBackoffMs", "ms"), num("reassemblyTimeoutSec", "s"), num("pollIntervalSec", "s"),
      num("maxVolumeM3", "m³", { step: 0.1 }),
    ],
  },
  {
    id: "pour", kind: "form",
    fields: [
      num("volumeToleranceM3", "m³", { min: 0, step: 0.1 }), num("siteFreeMinutes", "min", { min: 0 }),
      num("siteRatePerMinuteTTD", "TTD/min", { min: 0, step: 0.01 }),
    ],
  },
  {
    id: "statusLabels", kind: "form", entityKeys: STATUS_KEYS,
    fields: [{ key: "label", input: "text" }],
  },
  {
    id: "theme", kind: "form",
    fields: [
      { key: "sunriseLocal", input: "time" }, { key: "sunsetLocal", input: "time" },
      num("toNightBelowLux", "lux"), num("toDayAboveLux", "lux"), num("themeHoldSec", "s", { min: 0 }),
      { key: "driverVibrationDefault", input: "boolean" },
    ],
  },
  { id: "server", kind: "form", fields: [num("radioBufferMaxFrames", "frames"), num("operationalDayOffsetMinutes", "min")] },
  {
    id: "map", kind: "form",
    fields: [
      num("west", "deg", { min: -180, max: 180, step: 0.000001 }), num("south", "deg", { min: -90, max: 90, step: 0.000001 }),
      num("east", "deg", { min: -180, max: 180, step: 0.000001 }), num("north", "deg", { min: -90, max: 90, step: 0.000001 }),
    ],
  },
];

/**
 * The field with its unit settled for one entity: `unitWhen` applied against `values` (the entity or its text draft), and
 * dropped. A field with no `unitWhen` is returned as it is.
 */
export function resolveUnit(
  field: FieldDescriptor,
  values: Readonly<Record<string, unknown>>,
  classKinds?: ClassKinds,
): FieldDescriptor {
  const { unitWhen: w, unitByClass: c, ...rest } = field;
  if (!w && !c) return field;
  if (w && values[w.key] === w.equals) return { ...rest, unit: w.unit };
  if (c) {
    const name = values[c.key];
    if (typeof name === "string" && classKinds?.[name] === "READY_MIX") return { ...rest, unit: c.unit };
  }
  return rest;
}

/** Kind of each vehicle class by name, `DUMP` or `READY_MIX`, from the live configuration. */
export type ClassKinds = Readonly<Record<string, string>>;

/** Navigation order of the Settings Area: the four tables, then the forms (Req 10.2). */
export const PART_IDS: readonly PartId[] = PARTS.map((p) => p.id);

export function partOf(id: string): PartDescriptor | undefined {
  return PARTS.find((p) => p.id === id);
}

/** Navigation label of a part, for example `Vehicle classes`. */
export function partLabel(id: PartId): string {
  return PART_COPY[id].label;
}

/** Label of a field, for example `Nominal haul volume`. */
export function fieldLabel(part: PartId, key: string): string {
  return PART_COPY[part].fields[key]?.label ?? key;
}

/**
 * The range hint of a field in its unit, for example `16 to 248 bytes`, `0 or more yd³`, or `-90 to 90 deg`. Undefined when
 * the server has no range rule for the field (Req 7.10).
 */
export function rangeText(field: FieldDescriptor): string | undefined {
  if (field.input !== "number") return undefined;
  const suffix = field.unit && unitSymbol(field.unit) ? ` ${unitSymbol(field.unit)}` : "";
  if (field.min !== undefined && field.max !== undefined) return `${field.min} to ${field.max}${suffix}`;
  if (field.min !== undefined) return `${field.min} or more${suffix}`;
  if (field.max !== undefined) return `${field.max} or less${suffix}`;
  return undefined;
}
