// Unit conversion of the Settings forms (ghostlink-admin-maps Req 7.7, design "units.ts").
// A field shows a value in its display unit (`18.5 t`, `TTD 12.50`). The Admin API takes the value in the units of
// `SystemConfig` (tons, TTD, minutes) and stores integer tenths and cents itself. `displayToStored` turns the typed text
// into that API number without floating-point drift, and `storedToDisplay` turns it back into text, so the two are
// inverses on every value the unit can hold (Property 4). Pure functions: no I/O, no locale.

/** Display units of the Settings forms. The first nine are those of Req 7.7. The key `t` shows as `yd³`. */
export type SettingsUnit =
  | "min" | "t" | "m³" | "TTD" | "s" | "ms" | "km/h" | "days" | "deg"
  | "TTD/min" | "lux" | "bytes" | "frames" | "attempts" | "none";

export interface UnitSpec {
  /** Suffix drawn next to the field. Empty for `none`. */
  symbol: string;
  /** Digits after the decimal point that the API stores (tenths = 1, cents = 2). */
  decimals: number;
  /** Fewest digits after the point shown: `18.0 t`, `12.50`. Trailing zeros beyond this are trimmed. */
  minDecimals: number;
  /** True when the stored value is a whole number only. */
  integer: boolean;
}

const whole = (symbol: string): UnitSpec => ({ symbol, decimals: 0, minDecimals: 0, integer: true });

export const UNIT_SPECS: Readonly<Record<SettingsUnit, UnitSpec>> = {
  min: whole("min"),
  s: whole("s"),
  ms: whole("ms"),
  days: whole("days"),
  lux: whole("lux"),
  bytes: whole("bytes"),
  frames: whole("frames"),
  attempts: whole("attempts"),
  none: whole(""),
  "km/h": { symbol: "km/h", decimals: 1, minDecimals: 0, integer: false },
  // The key stays `t` (internal, Decision 8). Dump haul volumes and stockpiles are in cubic yards (haul-cubic-yards Req 8.7).
  t: { symbol: "yd³", decimals: 1, minDecimals: 1, integer: false },
  "m³": { symbol: "m³", decimals: 1, minDecimals: 1, integer: false },
  TTD: { symbol: "TTD", decimals: 2, minDecimals: 2, integer: false },
  "TTD/min": { symbol: "TTD/min", decimals: 2, minDecimals: 2, integer: false },
  // Latitude and longitude are entered to six decimals (about 0.1 m).
  deg: { symbol: "deg", decimals: 6, minDecimals: 2, integer: false },
};

/** The largest magnitude that scales to a safe integer for every unit. */
const MAX_SCALED = Number.MAX_SAFE_INTEGER;

const scaleOf = (unit: SettingsUnit): number => 10 ** UNIT_SPECS[unit].decimals;

/**
 * The number the API takes for typed text, or null when the text is not a number in that unit: empty, a unit or a
 * thousands separator inside, a comma as decimal point, an exponent, or more digits after the point than the unit holds.
 * The text is read digit by digit, so `0.1 + 0.2`-style drift cannot occur: the result is the double nearest the decimal.
 */
export function displayToStored(text: string, unit: SettingsUnit): number | null {
  const spec = UNIT_SPECS[unit];
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(text.trim());
  if (!m) return null;
  const frac = m[3] ?? "";
  if (frac.length > spec.decimals) return null;
  const digits = m[2] + frac.padEnd(spec.decimals, "0");
  const scaled = Number(digits);
  if (!Number.isSafeInteger(scaled) || scaled > MAX_SCALED) return null;
  if (scaled === 0) return 0; // "-0" and "-0.0" are zero
  const signed = m[1] === "-" ? -scaled : scaled;
  return signed / scaleOf(unit);
}

/**
 * Text of a stored value: fixed digits for the unit, trailing zeros trimmed down to the unit's minimum
 * (`18.5`, `18.0`, `12.50`, `10.03`). A value with more digits than the unit holds is rounded to them.
 */
export function storedToDisplay(value: number, unit: SettingsUnit): string {
  const spec = UNIT_SPECS[unit];
  if (!Number.isFinite(value)) return "";
  let text = value.toFixed(spec.decimals);
  if (spec.decimals > spec.minDecimals) {
    const [int, frac = ""] = text.split(".");
    let end = frac.length;
    while (end > spec.minDecimals && frac[end - 1] === "0") end -= 1;
    text = end > 0 ? `${int}.${frac.slice(0, end)}` : int!;
  }
  return text === "-0" || /^-0\.0+$/.test(text) ? text.slice(1) : text;
}

/** The stored integer unit of a value: tenths for `t` and `m³`, hundredths for `TTD` (Req 7.7). */
export function toScaledInteger(value: number, unit: SettingsUnit): number {
  return Math.round(value * scaleOf(unit));
}

/** The API number of a stored integer unit, the inverse of `toScaledInteger`. */
export function fromScaledInteger(scaled: number, unit: SettingsUnit): number {
  return scaled / scaleOf(unit);
}

/** The suffix drawn next to a field, for example `t` or `min`. Read-only quantities use `copy/format.ts`. */
export function unitSymbol(unit: SettingsUnit): string {
  return UNIT_SPECS[unit].symbol;
}
