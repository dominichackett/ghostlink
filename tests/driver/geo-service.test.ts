import { describe, expect, it } from "vitest";
import {
  GeoService,
  type GeoOptionsLike,
  type GeoPositionLike,
  type GeolocationLike,
  type WakeLockSentinelLike,
} from "../../src/driver/geo-service";

function pos(t: number, speed: number | null = null): GeoPositionLike {
  return { coords: { latitude: 10.5, longitude: -61.4, speed, heading: 90 }, timestamp: t };
}

class FakeGeo implements GeolocationLike {
  watchCb?: (p: GeoPositionLike) => void;
  watchErr?: (e: unknown) => void;
  cleared: number[] = [];
  currentCalls: GeoOptionsLike[] = [];
  next: GeoPositionLike | "error" = "error";
  watchPosition(s: (p: GeoPositionLike) => void, e: (x: unknown) => void) {
    this.watchCb = s;
    this.watchErr = e;
    return 7;
  }
  clearWatch(id: number) {
    this.cleared.push(id);
  }
  getCurrentPosition(s: (p: GeoPositionLike) => void, e: (x: unknown) => void, o?: GeoOptionsLike) {
    this.currentCalls.push(o ?? {});
    if (this.next === "error") e(new Error("denied"));
    else s(this.next);
  }
}

class FakeLock {
  requests = 0;
  sentinels: (WakeLockSentinelLike & { released: boolean })[] = [];
  reject = false;
  async request() {
    this.requests++;
    if (this.reject) throw new Error("no");
    const s = {
      released: false,
      async release() {
        s.released = true;
      },
    };
    this.sentinels.push(s);
    return s;
  }
}

describe("GeoService", () => {
  it("moves ACQUIRING -> FIX -> NO FIX and reports fix age in seconds", async () => {
    let now = 100_000;
    const geo = new FakeGeo();
    const svc = new GeoService({ geolocation: geo, now: () => now, maxFixAgeMs: 30_000 });
    await svc.start();
    expect(svc.snapshot().status).toBe("ACQUIRING");
    geo.watchCb!(pos(now, 10));
    expect(svc.snapshot()).toMatchObject({ status: "FIX", fixAgeSec: 0 });
    expect(svc.latestFix()?.speedKmh).toBeCloseTo(36);
    now += 12_500;
    expect(svc.snapshot().fixAgeSec).toBe(12);
    expect(svc.isStale()).toBe(false);
    now += 20_000;
    expect(svc.isStale()).toBe(true);
    geo.watchErr!(new Error("lost"));
    expect(svc.snapshot().status).toBe("NO FIX");
  });

  it("requests an on-demand fix with 30 s max age and 10 s timeout, and returns null on failure", async () => {
    const now = 1_000_000;
    const geo = new FakeGeo();
    const svc = new GeoService({ geolocation: geo, now: () => now, maxFixAgeMs: 30_000 });
    expect(await svc.getFix()).toBeNull();
    expect(geo.currentCalls[0]).toMatchObject({ maximumAge: 30_000, timeout: 10_000 });
    expect(svc.snapshot().status).toBe("NO FIX");
    geo.next = pos(now);
    expect((await svc.getFix())?.lat).toBe(10.5);
    expect(svc.snapshot().status).toBe("FIX");
    expect(await svc.getFix()).not.toBeNull();
    expect(geo.currentCalls).toHaveLength(2);
  });

  it("clears the watch and releases the Wake Lock on stop", async () => {
    const geo = new FakeGeo();
    const lock = new FakeLock();
    const svc = new GeoService({ geolocation: geo, wakeLock: lock, now: () => 0, maxFixAgeMs: 30_000 });
    await svc.start();
    expect(svc.snapshot().wakeLock).toBe("held");
    await svc.stop();
    expect(geo.cleared).toEqual([7]);
    expect(lock.sentinels[0].released).toBe(true);
    expect(svc.snapshot()).toMatchObject({ watching: false, wakeLock: "released" });
  });

  it("re-acquires the Wake Lock when the page is visible again", async () => {
    const lock = new FakeLock();
    const svc = new GeoService({ geolocation: new FakeGeo(), wakeLock: lock, now: () => 0, maxFixAgeMs: 1 });
    await svc.start();
    await svc.handleVisible();
    expect(lock.requests).toBe(1);
    lock.sentinels[0].released = true;
    await svc.handleVisible();
    expect(lock.requests).toBe(2);
  });

  it("warns when the Wake Lock is unavailable or rejected", async () => {
    const none = new GeoService({ geolocation: new FakeGeo(), now: () => 0, maxFixAgeMs: 1 });
    await none.start();
    expect(none.snapshot().wakeLockWarning).toBe(true);
    const lock = new FakeLock();
    lock.reject = true;
    const rej = new GeoService({ geolocation: new FakeGeo(), wakeLock: lock, now: () => 0, maxFixAgeMs: 1 });
    await rej.start();
    expect(rej.snapshot()).toMatchObject({ wakeLock: "rejected", wakeLockWarning: true });
  });
});
