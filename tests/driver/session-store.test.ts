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

  it("round-trips route, last haul volume and the paused flag", () => {
    const st = memoryStorage();
    const s = new SessionStore(st);
    s.setRoute({ source: 1, destination: 0x20 });
    s.setLastHaulVolumeTenths("DT-01", 185);
    s.setBeaconPaused(true);
    const again = new SessionStore(st);
    expect(again.getRoute()).toEqual({ source: 1, destination: 0x20 });
    expect(again.getLastHaulVolumeTenths("DT-01")).toBe(185);
    expect(again.getLastHaulVolumeTenths("DT-02")).toBeNull();
    expect(again.isBeaconPaused()).toBe(true);
    expect(st.data.get("ghostlink_last_haul_volume")).toBe(JSON.stringify({ callSign: "DT-01", tenths: 185 }));
    expect(st.data.has("ghostlink_last_tonnage")).toBe(false);
    expect(st.data.get("ghostlink_beacon_paused")).toBe("true");
  });

  it("removes the old ghostlink_last_tonnage key at startup, never reads it, and keeps every other key (Req 2.7)", () => {
    const st = memoryStorage();
    const seq = seqKey("DT-01");
    const kept: Array<[string, string]> = [
      ["ghostlink_call_sign", "DT-01"],
      ["ghostlink_route", JSON.stringify({ source: 1, destination: 0x20 })],
      ["ghostlink_beacon_paused", "false"],
      [seq, "7"],
      ["ghostlink_outbox_marker", "x"],
      ["ghostlink_tickets_marker", "y"],
    ];
    for (const [k, v] of kept) st.data.set(k, v);
    st.data.set("ghostlink_last_tonnage", JSON.stringify({ callSign: "DT-01", tenths: 185 }));

    const s = new SessionStore(st);

    expect(st.data.has("ghostlink_last_tonnage")).toBe(false);
    expect(s.getLastHaulVolumeTenths("DT-01")).toBeNull();
    for (const [k, v] of kept) expect(st.data.get(k)).toBe(v);
    expect(s.getCallSign()).toBe("DT-01");
    expect(s.getRoute()).toEqual({ source: 1, destination: 0x20 });
    expect(s.peekSeq("DT-01")).toBe(7);
    // A second start is a no-op.
    new SessionStore(st);
    expect(st.data.size).toBe(kept.length);
  });

  it("does not read a stored tonne value even when it is put back after startup", () => {
    const st = memoryStorage();
    const s = new SessionStore(st);
    st.data.set("ghostlink_last_tonnage", JSON.stringify({ callSign: "DT-01", tenths: 185 }));
    expect(s.getLastHaulVolumeTenths("DT-01")).toBeNull();
  });

  it("starts when the storage refuses the removal", () => {
    const st = memoryStorage();
    st.removeItem = () => {
      throw new Error("denied");
    };
    expect(() => new SessionStore(st)).not.toThrow();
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
