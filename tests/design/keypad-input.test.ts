import { describe, it, expect } from "vitest";
import { applyKeypadKey, entryToTenths, type KeypadKey } from "../../src/ui/keypad-input";

const type = (keys: KeypadKey[]) => keys.reduce((v, k) => applyKeypadKey(v, k), "");

describe("keypad tenths-only entry (Req 45.14)", () => {
  it("accepts one digit after the decimal point", () => {
    expect(type(["1", "8", ".", "5", "7"])).toBe("18.5");
  });
  it("ignores a second decimal point and starts with 0.", () => {
    expect(type([".", "5", "."])).toBe("0.5");
  });
  it("drops leading zeros and limits integer digits", () => {
    expect(type(["0", "7"])).toBe("7");
    expect(type(["1", "2", "3", "4"])).toBe("123");
  });
  it("backspace removes the last character", () => {
    expect(type(["1", ".", "5", "backspace", "backspace"])).toBe("1");
  });
  it("converts entries to integer tenths", () => {
    expect(entryToTenths("18.5")).toBe(185);
    expect(entryToTenths("6.")).toBe(60);
    expect(entryToTenths("")).toBeNull();
  });
});
