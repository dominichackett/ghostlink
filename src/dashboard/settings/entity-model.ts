// Pure model of the Settings forms and tables (ghostlink-admin-maps Req 5.3, 5.6, 5.10, 5.12, 6.1-6.3, 7.1, 7.3, 7.7, 7.10,
// 10.3-10.8, 10.14). It turns the answer of `GET /api/admin/config` into table rows and form values, text fields into
// the number the Admin API takes (through `units.ts`), and the answer of a change into one outcome the forms render:
// saved, invalid with a message per field, version conflict, confirmation required, session ended, offline, or failed.
// No I/O and no React, so the decisions are tested without a browser.
import { ENTITY_NOUN, entityDialogCopy as E, REFERENCE_NAMES } from "../../copy/settings-forms";
import { fieldLabel, partOf, rangeText, resolveUnit, type ClassKinds, type FieldDescriptor, type PartDescriptor, type PartId } from "./parts";
import type { AdminError, ApiResult, ConfigView, FieldMessage, ReferenceCountMap } from "./admin-api";
import { displayToStored, storedToDisplay, unitSymbol } from "./units";

export type TablePartId = "vehicleClasses" | "callSigns" | "sites" | "returnReasons";

export const TABLE_PART_IDS: readonly TablePartId[] = ["vehicleClasses", "callSigns", "sites", "returnReasons"];

export const isTablePart = (id: string): id is TablePartId => (TABLE_PART_IDS as readonly string[]).includes(id);

/** Key of the one entity of a singleton part: the `id = 1` row (Req 1). */
export const SINGLETON_ENTITY = "1";

const QUARRY_CODES: readonly string[] = ["TAPANA_QTZ", "MARACAS_LMS"];

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => typeof v === "object" && v !== null && !Array.isArray(v);
const rec = (v: unknown): Rec => (isRec(v) ? v : {});

// ---------------------------------------------------------------------------------------------------------------------
// Table rows
// ---------------------------------------------------------------------------------------------------------------------

export interface EntityRow {
  /** Permanent key: class name, call sign, site code or the decimal return reason code. */
  key: string;
  /** The entity in the units of `SystemConfig`, without the retired flag and without the key. */
  values: Rec;
  retired: boolean;
  /** One of the eight Protocol Sites (Req 6.2, 6.3). */
  protocol: boolean;
  /** Rows that refer to the key, per table (Req 5.12, 7.2, 7.5). Absent when the server sent none. */
  refs: ReferenceCountMap | undefined;
  /** Open tickets, active hydration timers and open loads of a call sign (Req 5.10). */
  open: ReferenceCountMap | undefined;
}

/** The rows of a table part, in the order of the configuration (Protocol Sites first). */
export function rowsOf(part: TablePartId, view: ConfigView): EntityRow[] {
  const cfg = view.config;
  const ref = (group: string, key: string, slot: string): ReferenceCountMap | undefined => view.references[group]?.[key]?.[slot];
  switch (part) {
    case "vehicleClasses":
      return Object.entries(rec(cfg.vehicleClasses)).map(([key, v]) => ({
        key, values: { ...rec(v) }, retired: false, protocol: false, refs: ref("vehicleClasses", key, "total"), open: undefined,
      }));
    case "callSigns":
      return Object.entries(rec(cfg.callSigns)).map(([key, v]) => {
        const { retired, ...values } = rec(v);
        return {
          key, values, retired: retired === true, protocol: false,
          refs: ref("callSigns", key, "total"), open: ref("callSigns", key, "open"),
        };
      });
    case "sites": {
      const protocol = Object.entries(rec(cfg.sites)).map(([key, v]): EntityRow => ({
        key, values: { kind: QUARRY_CODES.includes(key) ? "QUARRY" : "PLANT", ...rec(v) },
        retired: false, protocol: true, refs: undefined, open: undefined,
      }));
      const saved = Object.entries(rec(cfg.savedSites)).map(([key, v]): EntityRow => ({
        key, values: { kind: "POUR_SITE", ...rec(v) }, retired: false, protocol: false, refs: undefined, open: undefined,
      }));
      return [...protocol, ...saved];
    }
    case "returnReasons": {
      const list = Array.isArray(rec(cfg.pour).returnReasons) ? (rec(cfg.pour).returnReasons as unknown[]) : [];
      return list.filter(isRec).map((r): EntityRow => {
        const key = String(r.code);
        return {
          key, values: { name: r.name, label: r.label }, retired: r.retired === true, protocol: false,
          refs: ref("returnReasons", key, "total"), open: undefined,
        };
      });
    }
  }
}

/** Kind of each vehicle class, so a call sign shows its nominal volume in the unit of its class (haul-cubic-yards Req 8.10). */
export function classKindsOf(config: unknown): ClassKinds {
  const classes = rec((config as { vehicleClasses?: unknown } | null | undefined)?.vehicleClasses);
  const out: Record<string, string> = {};
  for (const [name, v] of Object.entries(classes)) {
    const kind = rec(v).kind;
    if (typeof kind === "string") out[name] = kind;
  }
  return out;
}

/** Names of the vehicle classes, for the select of a call sign. */
export function vehicleClassNames(view: ConfigView): string[] {
  return Object.keys(rec(view.config.vehicleClasses));
}

export interface CountLine {
  key: string;
  label: string;
  count: number;
}

export const sumCounts = (counts: ReferenceCountMap | undefined): number =>
  counts ? Object.values(counts).reduce((a, b) => a + b, 0) : 0;

/** Counted references with their names. Zero counts are left out unless `all` is set. */
export function countLines(counts: ReferenceCountMap | undefined, all = false): CountLine[] {
  return Object.entries(counts ?? {})
    .filter(([, n]) => all || n > 0)
    .map(([key, count]) => ({ key, label: REFERENCE_NAMES[key] ?? key.replace(/_/g, " "), count }));
}

/** The work still open for a call sign: tickets, timers and loads (Req 5.10). */
export const openWorkOf = (row: EntityRow): CountLine[] => countLines(row.open);

/**
 * Whether Remove is offered: only for an entry that nothing refers to (Req 5.11, 5.12, 7.5, 6.6). A vehicle class counts
 * the call signs that use it (Req 7.2). Saved Pour Sites carry no references. Protocol Sites cannot be removed (Req 6.3).
 */
export function isRemovable(part: TablePartId, row: EntityRow): boolean {
  if (part === "sites") return !row.protocol;
  if (part === "vehicleClasses") return (row.refs?.cfg_call_signs ?? 0) === 0;
  return sumCounts(row.refs) === 0;
}

/** Actions the row offers, in the order of the buttons. */
export type RowAction = "edit" | "remove" | "retire" | "restore";

export function rowActions(part: PartDescriptor, row: EntityRow): RowAction[] {
  const allowed = part.actions ?? [];
  const out: RowAction[] = [];
  if (allowed.includes("edit")) out.push("edit");
  if (allowed.includes("retire")) out.push(row.retired ? "restore" : "retire");
  if (allowed.includes("remove") && isRemovable(part.id as TablePartId, row)) out.push("remove");
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// Form values
// ---------------------------------------------------------------------------------------------------------------------

/** The entities of a form part: `{ entityKey: values }`. Null when the configuration lacks a block, which the form shows as empty. */
export function formEntities(part: PartDescriptor, view: ConfigView): Record<string, Rec> | null {
  const cfg = view.config;
  const one = (v: unknown): Record<string, Rec> | null => (isRec(v) ? { [SINGLETON_ENTITY]: { ...v } } : null);
  switch (part.id) {
    case "hydration": return one(cfg.hydration);
    case "transport": return one(cfg.transport);
    case "beacon": return one(cfg.beacon);
    case "tickets": return one(cfg.tickets);
    case "server": return one(cfg.server);
    case "pour": {
      if (!isRec(cfg.pour)) return null;
      const { returnReasons: _kept, ...rest } = cfg.pour;
      return { [SINGLETON_ENTITY]: rest };
    }
    case "theme": {
      if (!isRec(cfg.ui)) return null;
      const { statusLabels: _kept, ...rest } = cfg.ui;
      return { [SINGLETON_ENTITY]: rest };
    }
    case "map": return isRec(rec(cfg.map).bounds) ? one(rec(cfg.map).bounds) : null;
    case "loadingSites": {
      const src = rec(cfg.loadingSites);
      const out: Record<string, Rec> = {};
      for (const key of part.entityKeys ?? []) {
        if (!isRec(src[key])) return null;
        out[key] = { ...(src[key] as Rec) };
      }
      return out;
    }
    case "lowStock": {
      const src = rec(cfg.lowStockTons);
      const out: Record<string, Rec> = {};
      for (const key of part.entityKeys ?? []) {
        const [plant = "", aggregate = ""] = key.split("|");
        const tons = rec(src[plant])[aggregate];
        if (typeof tons !== "number") return null;
        out[key] = { tons };
      }
      return out;
    }
    case "statusLabels": {
      const src = rec(rec(cfg.ui).statusLabels);
      const out: Record<string, Rec> = {};
      for (const key of part.entityKeys ?? []) {
        if (typeof src[key] !== "string") return null;
        out[key] = { label: src[key] };
      }
      return out;
    }
    default:
      return null;
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Drafts: the text of the fields
// ---------------------------------------------------------------------------------------------------------------------

/** Text of every field of one entity, by field key. A boolean is `"true"` or `"false"`. */
export type Draft = Record<string, string>;

export function fieldText(field: FieldDescriptor, value: unknown): string {
  switch (field.input) {
    case "number": return typeof value === "number" ? storedToDisplay(value, field.unit ?? "none") : "";
    case "boolean": return value === true ? "true" : "false";
    default: return typeof value === "string" ? value : "";
  }
}

export function draftOf(fields: readonly FieldDescriptor[], values: Rec): Draft {
  const out: Draft = {};
  for (const f of fields) out[f.key] = fieldText(resolveUnit(f, values), values[f.key]);
  return out;
}

/** A blank draft for a new entry. A select starts empty so the administrator chooses; a boolean starts false. */
export function blankDraft(fields: readonly FieldDescriptor[]): Draft {
  const out: Draft = {};
  for (const f of fields) out[f.key] = f.input === "boolean" ? "false" : "";
  return out;
}

export function sameDraft(a: Draft, b: Draft): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) if ((a[k] ?? "") !== (b[k] ?? "")) return false;
  return true;
}

/** The entities whose draft differs from the loaded one, in the order of `order`. */
export function changedEntities(original: Record<string, Draft>, draft: Record<string, Draft>, order: readonly string[]): string[] {
  return order.filter((k) => !sameDraft(original[k] ?? {}, draft[k] ?? {}));
}

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

export type FieldErrorMap = Record<string, string>;

/**
 * The value the Admin API takes for a draft, in the units of `SystemConfig` (`displayToStored`), or one message per field
 * that cannot be read. Range checks use the descriptor's range; the server is the authority and may reject more (Req 7.10).
 */
export function valueFromDraft(
  part: PartId, fields: readonly FieldDescriptor[], draft: Draft, classKinds?: ClassKinds,
): { value: Rec; errors: FieldErrorMap } {
  const value: Rec = {};
  const errors: FieldErrorMap = {};
  for (const field of fields) {
    if (field.readOnly) continue;
    const f = resolveUnit(field, draft, classKinds);
    const label = fieldLabel(part, f.key);
    const text = (draft[f.key] ?? "").trim();
    const unit = f.unit ? unitSymbol(f.unit) || undefined : undefined;
    switch (f.input) {
      case "boolean":
        value[f.key] = text === "true";
        break;
      case "select":
        if (text === "") {
          if (!f.optional) errors[f.key] = E.selectEmpty(label);
        } else value[f.key] = text;
        break;
      case "number": {
        if (text === "") {
          if (!f.optional) errors[f.key] = E.fieldEmpty(label, unit);
          break;
        }
        const n = displayToStored(text, f.unit ?? "none");
        if (n === null) {
          errors[f.key] = E.numberInvalid(label, unit, decimalsOf(f));
          break;
        }
        if ((f.min !== undefined && n < f.min) || (f.max !== undefined && n > f.max)) {
          errors[f.key] = E.numberRange(label, rangeText(f) ?? "");
          break;
        }
        value[f.key] = n;
        break;
      }
      case "time":
        if (text === "") errors[f.key] = E.fieldEmpty(label, undefined);
        else if (!TIME.test(text)) errors[f.key] = E.timeInvalid(label);
        else value[f.key] = text;
        break;
      default: // text and url
        if (text === "") errors[f.key] = E.fieldEmpty(label, undefined);
        else if (f.maxLength !== undefined && text.length > f.maxLength) errors[f.key] = E.textTooLong(label, f.maxLength);
        else value[f.key] = text;
    }
  }
  return { value, errors };
}

function decimalsOf(f: FieldDescriptor): number {
  const step = f.step ?? 1;
  if (step >= 1) return 0;
  return Math.min(6, Math.max(0, Math.round(-Math.log10(step))));
}

/** Upper case for a key that the server compares in upper case (call sign, site code). Req 5.3. */
export function normaliseKeyText(part: TablePartId, text: string): string {
  return part === "callSigns" || part === "sites" ? text.toUpperCase() : text;
}

const KEY_RULES: Record<TablePartId, string> = {
  vehicleClasses: "Enter any name.",
  callSigns: "Use 1 to 8 characters of A to Z, 0 to 9 and hyphen.",
  sites: "Use 1 to 32 characters of A to Z, 0 to 9 and underscore.",
  returnReasons: "Enter a whole number from 1 to 255.",
};

/** The permanent key of a new entry, or its message. */
export function keyFromText(part: TablePartId, text: string, label: string): { key: string } | { error: string } {
  const t = normaliseKeyText(part, text.trim());
  if (t === "") return { error: E.keyEmpty(label) };
  const id = partOf(part)?.identity;
  if (part === "returnReasons") {
    const n = Number(t);
    if (!/^\d+$/.test(t) || n < (id?.min ?? 1) || n > (id?.max ?? 255)) return { error: E.keyInvalid(label, KEY_RULES[part]) };
    return { key: String(n) };
  }
  if (id?.pattern && !id.pattern.test(t)) return { error: E.keyInvalid(label, KEY_RULES[part]) };
  return { key: t };
}

// ---------------------------------------------------------------------------------------------------------------------
// Answers of a change
// ---------------------------------------------------------------------------------------------------------------------

export interface FieldErrors {
  /** Message per field key. */
  fields: FieldErrorMap;
  /** Messages that name no field of the form. */
  form: string[];
}

/** Last part of a dotted field path: `savedSites.X.lat` gives `lat`. */
const lastSegment = (path: string): string => path.split(".").at(-1) ?? path;

/**
 * Puts the messages of a 422 on the form fields they name (Req 7.10, 10.6). A message names its field as the last part of a
 * dotted path. A message about the whole entry goes to the vehicle class field when it names the class, to latitude when
 * it says the position is outside the map bounds, and to the key field otherwise. A part with one field per entity puts every
 * message on it. A message that names no field stays on the form.
 */
export function mapChangeErrors(
  part: PartDescriptor, entity: string | undefined, items: readonly FieldMessage[],
): FieldErrors {
  const out: FieldErrors = { fields: {}, form: [] };
  const known = new Set(part.fields.filter((f) => !f.readOnly).map((f) => f.key));
  const put = (key: string, message: string): void => {
    if (out.fields[key] === undefined) out.fields[key] = message;
  };
  for (const item of items) {
    const last = lastSegment(item.field);
    if (known.has(last)) put(last, item.message);
    else if (entity !== undefined && last === entity) {
      if (/vehicle class/i.test(item.message) && known.has("vehicleClass")) put("vehicleClass", item.message);
      else if (/outside map\.bounds/i.test(item.message) && known.has("lat")) put("lat", item.message);
      else if (part.identity) put(part.identity.key, item.message);
      else out.form.push(item.message);
    } else if (entity !== undefined && part.fields.length === 1 && known.has(part.fields[0]!.key)) put(part.fields[0]!.key, item.message);
    else out.form.push(item.message);
  }
  return out;
}

export type Outcome =
  | { kind: "saved"; version: number; changed: boolean }
  | { kind: "invalid"; errors: FieldErrors; message: string }
  /** Another change committed after the form was loaded (Req 10.7). Nothing was saved. */
  | { kind: "conflict"; message: string; currentVersion: number; lastActor: string | null; lastAt: string | null }
  /** The server asks the administrator to confirm, then the change is sent again with `confirmed: true` (Req 5.10). */
  | { kind: "confirm"; message: string }
  | { kind: "session"; message: string }
  | { kind: "offline"; message: string }
  | { kind: "failed"; message: string; code?: string; counts?: ReferenceCountMap };

const asCounts = (v: unknown): ReferenceCountMap | undefined =>
  isRec(v) ? Object.fromEntries(Object.entries(v).filter(([, n]) => typeof n === "number")) as ReferenceCountMap : undefined;

/** The one outcome the form renders for the answer of a configuration change. */
export function classifyOutcome(
  result: ApiResult<{ version: number; changed: boolean }>,
  ctx: { part: PartDescriptor; entity?: string },
): Outcome {
  if (result.ok) return { kind: "saved", version: result.data.version, changed: result.data.changed };
  const e: AdminError = result.error;
  const identity = ctx.part.identity?.key;
  // A taken code or name belongs on its field (Req 6.4, 6.5).
  if ((e.code === "SITE_CODE_TAKEN" || e.code === "ALREADY_EXISTS") && identity) {
    return { kind: "invalid", errors: { fields: { [identity]: e.message }, form: [] }, message: e.message };
  }
  if (e.code === "SITE_NAME_TAKEN") {
    return { kind: "invalid", errors: { fields: { name: e.message }, form: [] }, message: e.message };
  }
  switch (e.kind) {
    case "conflict":
      return {
        kind: "conflict", message: e.message, currentVersion: e.conflict?.currentVersion ?? 0,
        lastActor: e.conflict?.lastActor ?? null, lastAt: e.conflict?.lastAt ?? null,
      };
    case "confirm": return { kind: "confirm", message: e.message };
    case "session": return { kind: "session", message: e.message };
    case "network": return { kind: "offline", message: e.message };
    case "invalid": {
      if (e.errors && e.errors.length > 0) {
        return { kind: "invalid", errors: mapChangeErrors(ctx.part, ctx.entity, e.errors), message: e.message };
      }
      return { kind: "failed", message: e.message, ...(e.code ? { code: e.code } : {}), ...(asCounts(e.counts) ? { counts: asCounts(e.counts)! } : {}) };
    }
    default:
      return {
        kind: "failed", message: e.message, ...(e.code ? { code: e.code } : {}),
        ...(asCounts(e.counts) ? { counts: asCounts(e.counts)! } : {}),
      };
  }
}

/** Display text of a stored value in a table cell, with its unit (`18.5 yd³`). `entity` settles a unit that depends on another field. */
export function cellText(descriptor: FieldDescriptor, value: unknown, entity: Rec = {}, classKinds?: ClassKinds): string {
  if (descriptor.input === "boolean") return value === true ? "ON" : "OFF";
  const field = resolveUnit(descriptor, entity, classKinds);
  const t = fieldText(field, value);
  if (t === "") return "";
  const unit = field.unit ? unitSymbol(field.unit) : "";
  return unit ? `${t}\u00A0${unit}` : t;
}

/** `1 (0x01)` for a return reason code. */
export function reasonCodeText(key: string): string {
  const n = Number(key);
  return Number.isInteger(n) ? `${n} (0x${n.toString(16).toUpperCase().padStart(2, "0")})` : key;
}

export const nounOf = (part: TablePartId): { one: string; many: string } => ENTITY_NOUN[part];
