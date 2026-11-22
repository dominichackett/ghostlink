import { describe, it, expect } from "vitest";
import { buttonsFor, buttonsForCallSign } from "../../src/driver/button-set";
import { StatusCode } from "../../src/protocol/types";

describe("button set (Req 5.1, 5.11)", () => {
  it("dump truck shows four buttons in lifecycle order", () => {
    expect(buttonsFor("DUMP")).toEqual([
      StatusCode.LOADED,
      StatusCode.EN_ROUTE,
      StatusCode.DUMPED_AT_HOPPER,
      StatusCode.RETURNING,
    ]);
  });

  it("ready-mix shows seven buttons with no DUMPED_AT_HOPPER", () => {
    const b = buttonsFor("READY_MIX");
    expect(b).toEqual([0xa0, 0xa1, 0xd0, 0xd1, 0xd2, 0xa3, 0xd3]);
    expect(b).not.toContain(StatusCode.DUMPED_AT_HOPPER);
  });

  it("reads the kind of the stored call sign from the config", () => {
    const cfg = { callSigns: { D1: { kind: "DUMP" as const }, M1: { kind: "READY_MIX" as const }, X: { kind: null } } };
    expect(buttonsForCallSign(cfg, "D1")).toHaveLength(4);
    expect(buttonsForCallSign(cfg, "M1")).toHaveLength(7);
    expect(buttonsForCallSign(cfg, "X")).toBeNull();
    expect(buttonsForCallSign(cfg, "NOPE")).toBeNull();
    expect(buttonsForCallSign(null, "D1")).toBeNull();
  });
});
