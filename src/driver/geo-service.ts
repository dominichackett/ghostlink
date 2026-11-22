// Driver App GPS tracking and Screen Wake Lock (Req 5.3, 24.1-24.6, 24.10).
// Browser APIs are injected so the service runs in Node tests.

/** On-demand fix limits (Req 5.3, 29.7). */
export const ON_DEMAND_MAX_AGE_MS = 30_000;
export const ON_DEMAND_TIMEOUT_MS = 10_000;

export type GpsStatus = "ACQUIRING" | "FIX" | "NO FIX";

export interface GpsFix {
  lat: number;
  lon: number;
  /** Km/h, undefined when the device reports no speed. */
  speedKmh?: number;
  /** Degrees `[0, 360)`, undefined when unavailable. */
  headingDeg?: number;
  /** Position time in ms since the epoch. */
  timestampMs: number;
}

export interface GeoPositionLike {
  coords: { latitude: number; longitude: number; speed: number | null; heading: number | null };
  timestamp: number;
}
export interface GeoOptionsLike {
  enableHighAccuracy?: boolean;
  maximumAge?: number;
  timeout?: number;
}
export interface GeolocationLike {
  watchPosition(
    success: (p: GeoPositionLike) => void,
    error: (e: unknown) => void,
    options?: GeoOptionsLike,
  ): number;
  clearWatch(id: number): void;
  getCurrentPosition(
    success: (p: GeoPositionLike) => void,
    error: (e: unknown) => void,
    options?: GeoOptionsLike,
  ): void;
}

export interface WakeLockSentinelLike {
  released?: boolean;
  release(): Promise<void>;
  addEventListener?(type: "release", listener: () => void): void;
}
export interface WakeLockLike {
  request(type: "screen"): Promise<WakeLockSentinelLike>;
}

/** What `FrameAssembler` needs from a position source. */
export interface FixSource {
  /** Fix for a status frame: cached up to 30 s, else a new request with a 10 s timeout. Null when it fails. */
  getFix(): Promise<GpsFix | null>;
  /** Latest fix from the watch, or null. */
  latestFix(): GpsFix | null;
  /** True when there is no fix or it is older than the maximum GPS fix age (Req 24.2). */
  isStale(): boolean;
}

export interface GeoServiceDeps {
  geolocation: GeolocationLike | null;
  wakeLock?: WakeLockLike | null;
  now: () => number;
  /** `beacon.maxGpsFixAgeSec` from `/api/config`, in ms (Req 24.2). */
  maxFixAgeMs: number;
}

export type WakeLockState = "released" | "held" | "unavailable" | "rejected";

export interface GeoSnapshot {
  status: GpsStatus;
  /** Age of the latest fix in whole seconds, null when there is none (Req 24.3). */
  fixAgeSec: number | null;
  watching: boolean;
  wakeLock: WakeLockState;
  /** True when the screen may lock and stop beaconing (Req 24.6). */
  wakeLockWarning: boolean;
}

function toFix(p: GeoPositionLike): GpsFix {
  const { latitude, longitude, speed, heading } = p.coords;
  return {
    lat: latitude,
    lon: longitude,
    speedKmh: speed !== null && Number.isFinite(speed) && speed >= 0 ? speed * 3.6 : undefined,
    headingDeg: heading !== null && Number.isFinite(heading) ? ((heading % 360) + 360) % 360 : undefined,
    timestampMs: p.timestamp,
  };
}

export class GeoService implements FixSource {
  private fix: GpsFix | null = null;
  private failed = false;
  private watchId: number | null = null;
  private active = false;
  private sentinel: WakeLockSentinelLike | null = null;
  private wakeState: WakeLockState = "released";
  private readonly listeners = new Set<() => void>();

  constructor(private readonly deps: GeoServiceDeps) {}

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Start the watch and acquire the Wake Lock (Req 24.1, 24.4). */
  async start(): Promise<void> {
    if (this.active) return;
    this.active = true;
    this.failed = false;
    const geo = this.deps.geolocation;
    if (geo) {
      this.watchId = geo.watchPosition(
        (p) => this.onFix(toFix(p)),
        () => {
          this.failed = true;
          this.emit();
        },
        { enableHighAccuracy: true, maximumAge: 0, timeout: ON_DEMAND_TIMEOUT_MS },
      );
    } else {
      this.failed = true;
    }
    this.emit();
    await this.acquireWakeLock();
  }

  /** Clear the watch and release the Wake Lock (Req 24.4, 24.10). */
  async stop(): Promise<void> {
    this.active = false;
    if (this.watchId !== null && this.deps.geolocation) this.deps.geolocation.clearWatch(this.watchId);
    this.watchId = null;
    const s = this.sentinel;
    this.sentinel = null;
    this.wakeState = "released";
    if (s) {
      try {
        await s.release();
      } catch {
        /* already released */
      }
    }
    this.emit();
  }

  /** Page became visible: re-acquire a Wake Lock the browser released (Req 24.5). */
  async handleVisible(): Promise<void> {
    if (!this.active) return;
    if (!this.sentinel || this.sentinel.released) await this.acquireWakeLock();
  }

  latestFix(): GpsFix | null {
    return this.fix;
  }

  isStale(): boolean {
    return this.fix === null || this.deps.now() - this.fix.timestampMs > this.deps.maxFixAgeMs;
  }

  async getFix(): Promise<GpsFix | null> {
    const cached = this.fix;
    if (cached && this.deps.now() - cached.timestampMs <= ON_DEMAND_MAX_AGE_MS) return cached;
    const geo = this.deps.geolocation;
    if (!geo) {
      this.failed = true;
      this.emit();
      return null;
    }
    return new Promise<GpsFix | null>((resolve) => {
      geo.getCurrentPosition(
        (p) => {
          const f = toFix(p);
          this.onFix(f);
          resolve(f);
        },
        () => {
          this.failed = true;
          this.emit();
          resolve(null);
        },
        { enableHighAccuracy: true, maximumAge: ON_DEMAND_MAX_AGE_MS, timeout: ON_DEMAND_TIMEOUT_MS },
      );
    });
  }

  snapshot(): GeoSnapshot {
    const status: GpsStatus = this.failed ? "NO FIX" : this.fix ? "FIX" : "ACQUIRING";
    return {
      status,
      fixAgeSec: this.fix ? Math.max(0, Math.floor((this.deps.now() - this.fix.timestampMs) / 1000)) : null,
      watching: this.watchId !== null,
      wakeLock: this.wakeState,
      wakeLockWarning: this.active && (this.wakeState === "unavailable" || this.wakeState === "rejected"),
    };
  }

  private onFix(f: GpsFix): void {
    // Ignore a fix older than the one held, which a delayed on-demand reply can produce.
    if (!this.fix || f.timestampMs >= this.fix.timestampMs) this.fix = f;
    this.failed = false;
    this.emit();
  }

  private async acquireWakeLock(): Promise<void> {
    const wl = this.deps.wakeLock;
    if (!wl) {
      this.wakeState = "unavailable";
      this.emit();
      return;
    }
    try {
      const s = await wl.request("screen");
      if (!this.active) {
        await s.release();
        return;
      }
      this.sentinel = s;
      this.wakeState = "held";
      s.addEventListener?.("release", () => {
        if (this.sentinel === s) {
          this.wakeState = "released";
          this.emit();
        }
      });
    } catch {
      this.wakeState = "rejected";
    }
    this.emit();
  }

  private emit(): void {
    for (const l of this.listeners) l();
  }
}
