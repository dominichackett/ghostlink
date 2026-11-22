import { describe, expect, it } from "vitest";
import { SessionStore, seqKey } from "../../src/driver/session-store";
import { memoryStorage } from "./memory-storage";

describe("SessionStore", () => {
  it("stores and clears the call sign under ghostlink_call_sign", () => {
    const st = memoryStorage();
    const s = new SessionStore(st);
    expect(s.getCallSign()).toBeNull();
    s.setCallSign("DT-01");
    expect(st.data.get("ghostlink_call_sign")).toBe("DT-01");
    s.clearCallSign();
    expect(s.getCallSign()).toBeNull();
  });

  it("round-trips route, tonnage and the paused flag", () => {
    const st = memoryStorage();
    const s = new SessionStore(st);
    s.setRoute({ source: 1, destination: 0x20 });
    s.setLastTonnageTenths("DT-01", 185);
    s.setBeaconPaused(true);
    const again = new SessionStore(st);
    expect(again.getRoute()).toEqual({ source: 1, destination: 0x20 });
    expect(again.getLastTonnageTenths("DT-01")).toBe(185);
    expect(again.getLastTonnageTenths("DT-02")).toBeNull();
    expect(again.isBeaconPaused()).toBe(true);
    expect(st.data.has("ghostlink_last_tonnage")).toBe(true);
    expect(st.data.get("ghostlink_beacon_paused")).toBe("true");
  });

  it("increments the Sequence Number per call sign, persists it, and wraps 65535 to 0", () => {
    const st = memoryStorage();
    const s = new SessionStore(st);
    expect(s.nextSeq("A")).toBe(1);
    expect(s.nextSeq("A")).toBe(2);
    expect(s.nextSeq("B")).toBe(1);
    expect(st.data.get(seqKey("A"))).toBe("2");
    expect(new SessionStore(st).nextSeq("A")).toBe(3);
    st.data.set(seqKey("A"), "65535");
    expect(s.nextSeq("A")).toBe(0);
  });

  it("treats corrupt stored values as defaults", () => {
    const st = memoryStorage();
    st.data.set("ghostlink_route", "{bad");
    st.data.set(seqKey("A"), "junk");
    const s = new SessionStore(st);
    expect(s.getRoute()).toBeNull();
    expect(s.nextSeq("A")).toBe(1);
  });
});
