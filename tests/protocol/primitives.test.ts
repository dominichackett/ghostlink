import { describe, expect, it } from "vitest";
import { crc16 } from "../../src/protocol/crc16";
import { frameId } from "../../src/protocol/frame-id";
import { CRC16_CHECK_VALUE, MAX_FRAME_LEN, PROTOCOL_VERSION } from "../../src/protocol/constants";
import { INGEST_STATUS_CODES, StatusCode } from "../../src/protocol/types";
import { isStructurallyValidReturnReason, ReturnReason } from "../../src/protocol/return-reasons";

describe("crc16", () => {
  it("matches the CCITT-FALSE check value for '123456789'", () => {
    const bytes = new TextEncoder().encode("123456789");
    expect(crc16(bytes)).toBe(0x29b1);
    expect(CRC16_CHECK_VALUE).toBe(0x29b1);
  });
  it("returns the init value for empty input", () => {
    expect(crc16(new Uint8Array())).toBe(0xffff);
  });
});

describe("frameId", () => {
  it("formats callSign:seq(5):timestamp", () => {
    expect(frameId("TRK07", 42, 1718000000)).toBe("TRK07:00042:1718000000");
    expect(frameId("TRK07", 0, 1)).toBe("TRK07:00000:1");
    expect(frameId("ABCD-123", 65535, 4294967295)).toBe("ABCD-123:65535:4294967295");
  });
});

describe("constants and codes", () => {
  it("defines version, max frame length, and status codes", () => {
    expect(PROTOCOL_VERSION).toBe(0x02);
    expect(MAX_FRAME_LEN).toBe(286);
    expect(StatusCode.POUR_COMPLETE).toBe(0xd2);
    expect(INGEST_STATUS_CODES).not.toContain(StatusCode.TICKET_DOWNLINK);
  });
  it("accepts any byte as a structurally valid return reason", () => {
    expect(ReturnReason.HYDRATION_EXPIRED).toBe(0x05);
    expect(isStructurallyValidReturnReason(0xff)).toBe(true);
    expect(isStructurallyValidReturnReason(256)).toBe(false);
  });
});
