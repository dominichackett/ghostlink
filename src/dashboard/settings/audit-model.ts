// Pure decisions of the audit view (ghostlink-admin-maps Req 11.5-11.7): the date filters in America/Port_of_Spain as the UTC
// bounds the Admin API takes, and the old and new values of an entry in the units of the Settings forms.
import { auditCopy } from "../../copy/settings-forms";
import { fieldLabel, partOf, resolveUnit, type ClassKinds, type PartId } from "./parts";
import { storedToDisplay, unitSymbol } from "./units";

/** Port of Spain is UTC-4 all year, with no daylight saving time. */
const UTC_OFFSET_HOURS = -4;

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** The calendar date of `YYYY-MM-DD` text, or null when it is not a real date. */
export function parseDateText(text: string): { y: number; m: number; d: number } | null {
  const m = DATE.exec(text.trim());
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const probe = new Date(Date.UTC(y, mo - 1, d));
  if (probe.getUTCFullYear() !== y || probe.getUTCMonth() !== mo - 1 || probe.getUTCDate() !== d) return null;
  return { y, m: mo, d };
}

const iso = (ms: number): string => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");

/** First instant of the date in America/Port_of_Spain, as ISO UTC: `2025-03-12` gives `2025-03-12T04:00:00Z`. */
export function dayStartIso(text: string): string | null {
  const p = parseDateText(text);
  return p ? iso(Date.UTC(p.y, p.m - 1, p.d, -UTC_OFFSET_HOURS, 0, 0)) : null;
}

/** Last second of the date in America/Port_of_Spain, as ISO UTC: `2025-03-12` gives `2025-03-13T03:59:59Z`. */
export function dayEndIso(text: string): string | null {
  const p = parseDateText(text);
  return p ? iso(Date.UTC(p.y, p.m - 1, p.d, 23 - UTC_OFFSET_HOURS, 59, 59)) : null;
}

export interface AuditFilterText {
  part: string;
  entity: string;
  actor: string;
  from: string;
  to: string;
}

export const EMPTY_FILTER: AuditFilterText = { part: "", entity: "", actor: "", from: "", to: "" };

/** Messages of the date fields, or none when the filter can be sent. */
export function validateFilter(f: AuditFilterText): { from?: string; to?: string } {
  const out: { from?: string; to?: string } = {};
  const from = f.from.trim() === "" ? undefined : parseDateText(f.from);
  const to = f.to.trim() === "" ? undefined : parseDateText(f.to);
  if (f.from.trim() !== "" && !from) out.from = auditCopy.filters.dateInvalid(auditCopy.filters.from);
  if (f.to.trim() !== "" && !to) out.to = auditCopy.filters.dateInvalid(auditCopy.filters.to);
  if (from && to && Date.UTC(from.y, from.m - 1, from.d) > Date.UTC(to.y, to.m - 1, to.d)) out.from = auditCopy.filters.dateOrder;
  return out;
}

/** Query of the Admin API for a valid filter. A blank field is left out. */
export function queryOf(f: AuditFilterText): { part?: string; entity?: string; actor?: string; from?: string; to?: string } {
  return {
    ...(f.part ? { part: f.part } : {}),
    ...(f.entity.trim() ? { entity: f.entity.trim() } : {}),
    ...(f.actor.trim() ? { actor: f.actor.trim() } : {}),
    ...(f.from.trim() ? { from: dayStartIso(f.from)! } : {}),
    ...(f.to.trim() ? { to: dayEndIso(f.to)! } : {}),
  };
}

const isRec = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** `Nominal haul volume 18.5 yd³, Kind DUMP`: the value of an audit entry with the labels and units of the Settings form. */
export function describeAuditValue(part: string, value: unknown, classKinds?: ClassKinds): string {
  if (value === null || value === undefined) return auditCopy.noValue;
  if (!isRec(value)) return String(value);
  const descriptor = partOf(part);
  const entries = Object.entries(value);
  if (entries.length === 0) return auditCopy.noValue;
  return entries.map(([key, v]) => {
    const declared = descriptor?.fields.find((f) => f.key === key);
    const field = declared ? resolveUnit(declared, value, classKinds) : undefined;
    const label = descriptor && field ? fieldLabel(descriptor.id as PartId, key) : key;
    if (typeof v === "number" && field?.unit) {
      const symbol = unitSymbol(field.unit);
      return `${label} ${storedToDisplay(v, field.unit)}${symbol ? `\u00A0${symbol}` : ""}`;
    }
    if (typeof v === "boolean") return `${label} ${v ? "yes" : "no"}`;
    if (v === null || v === undefined) return `${label} ${auditCopy.noValue}`;
    return `${label} ${typeof v === "object" ? JSON.stringify(v) : String(v)}`;
  }).join(", ");
}
