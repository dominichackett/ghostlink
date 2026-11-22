/** Tenths-only keypad entry (Req 45.14, 29.2). Pure so it can be tested in Node. */

export type KeypadKey = "0" | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "." | "backspace";

export const KEYPAD_LAYOUT: readonly KeypadKey[] = ["1", "2", "3", "4", "5", "6", "7", "8", "9", ".", "0", "backspace"];

/** Digits allowed before the decimal point. */
export const KEYPAD_MAX_INTEGER_DIGITS = 3;

/** Returns the next entry string. The entry never has more than one digit after the point. */
export function applyKeypadKey(value: string, key: KeypadKey, maxIntegerDigits = KEYPAD_MAX_INTEGER_DIGITS): string {
  if (key === "backspace") return value.slice(0, -1);
  if (key === ".") {
    if (value.includes(".")) return value;
    return value === "" ? "0." : `${value}.`;
  }
  const point = value.indexOf(".");
  if (point >= 0) return value.length - point - 1 >= 1 ? value : value + key;
  if (value === "0") return key; // no leading zeros
  return value.length >= maxIntegerDigits ? value : value + key;
}

/** Entry string to integer tenths: `"18.5"` is 185, `"6."` is 60, `""` is null. */
export function entryToTenths(value: string): number | null {
  if (value === "" || value === ".") return null;
  const [i, f = ""] = value.split(".");
  return Number(i || "0") * 10 + Number(f.slice(0, 1) || "0");
}
