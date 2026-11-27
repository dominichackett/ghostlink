import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { validateConfig, type SystemConfig } from "../../config/config-schema";
import type { MapBounds } from "../../config/map-bounds";
import { testConfig as systemConfig } from "../fixtures/test-config";
import { InMemoryRepo } from "../../src/server/db/memory-repo";
import { TicketService } from "../../src/server/tickets/ticket-service";
import { validateTicketInput, type TicketInput } from "../../src/server/tickets/ticket-validation";

const resolved = validateConfig(structuredClone(systemConfig) as SystemConfig);
if (!resolved.valid) throw new Error("default config invalid");
const base = resolved.config;
const withBounds = (bounds: MapBounds) => ({ ...base, map: { bounds } });
const NOW = new Date("2025-01-01T10:00:00.000Z");
const RUNS = { numRuns: 200 };

const valid = (o: Partial<TicketInput> = {}): TicketInput => ({
  callSign: "TM-01", customer: "Acme Builders", jobSite: "Chaguanas Site", siteLat: 10.5, siteLon: -61.4,
  mixDesign: "M25", volumeM3: 6, batchTime: "2025-01-01T08:30:00Z", notes: "Gate B", ...o,
});

/** Ordered bounds inside the world, in thousandths of a degree so edges are exact. */
const boundsArb: fc.Arbitrary<MapBounds> = fc.tuple(
  fc.integer({ min: -180_000, max: 179_999 }), fc.integer({ min: -90_000, max: 89_999 }),
  fc.integer({ min: 1, max: 360_000 }), fc.integer({ min: 1, max: 180_000 }),
).map(([w, s, dw, ds]) => ({
  west: w / 1000, south: s / 1000, east: Math.min(180_000, w + dw) / 1000, north: Math.min(90_000, s + ds) / 1000,
}));

/** A coordinate near an interesting value: the bounds edges, the range limits, or any double. */
const coord = (edges: number[], limit: number) => fc.oneof(
  fc.constantFrom(...edges, -limit, limit, 0),
  fc.double({ min: -limit - 20, max: limit + 20, noNaN: true }),
  fc.constantFrom(Number.NaN, Infinity, -Infinity),
);

describe("Property 15: Coordinate acceptance equals the combined bounds rule", () => {
  // Feature: ghostlink-admin-maps, Property 15: Coordinate acceptance equals the combined bounds rule
  // **Validates: Requirements 20.1, 20.7, 24.4**
  it("accepts a new ticket's pair iff it is within -90..90, -180..180 and the Map Bounds", () => {
    fc.assert(fc.property(
      boundsArb.chain((b) => fc.tuple(fc.constant(b), coord([b.south, b.north], 90), coord([b.west, b.east], 180))),
      ([b, lat, lon]) => {
        const expected =
          Number.isFinite(lat) && Number.isFinite(lon) &&
          lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180 &&
          lat >= b.south && lat <= b.north && lon >= b.west && lon <= b.east;
        const r = validateTicketInput(valid({ siteLat: lat, siteLon: lon }), withBounds(b));
        expect(r.ok).toBe(expected);
        if (!r.ok) expect(["siteLat", "siteLon"]).toContain(r.field);
      },
    ), RUNS);
  });

  it("the Ticket Service stores a pair iff the same rule accepts it", async () => {
    await fc.assert(fc.asyncProperty(
      boundsArb.chain((b) => fc.tuple(fc.constant(b), coord([b.south, b.north], 90), coord([b.west, b.east], 180))),
      async ([b, lat, lon]) => {
        const svc = new TicketService({ repo: new InMemoryRepo(), config: { get: () => withBounds(b) }, now: () => NOW });
        const accepted = (await svc.create(valid({ siteLat: lat, siteLon: lon }))).ok;
        const expected = lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180 &&
          lat >= b.south && lat <= b.north && lon >= b.west && lon <= b.east;
        expect(accepted).toBe(expected);
      },
    ), RUNS);
  });
});

describe("Property 16: Unchanged coordinates on an update skip the bounds check", () => {
  // Feature: ghostlink-admin-maps, Property 16: Unchanged coordinates on an update skip the bounds check
  // **Validates: Requirements 20.2**
  it("reports no bounds error when the update keeps the stored revision's coordinates, whatever the bounds", async () => {
    await fc.assert(fc.asyncProperty(
      fc.double({ min: -90, max: 90, noNaN: true }), fc.double({ min: -180, max: 180, noNaN: true }), boundsArb,
      async (lat, lon, narrowed) => {
        // Stored while the bounds were the whole world, then the bounds changed to an arbitrary rectangle.
        let active = withBounds({ west: -180, south: -90, east: 180, north: 90 });
        const svc = new TicketService({ repo: new InMemoryRepo(), config: { get: () => active }, now: () => NOW });
        const created = await svc.create(valid({ siteLat: lat, siteLon: lon }));
        expect(created.ok).toBe(true);
        if (!created.ok) return;
        active = withBounds(narrowed);

        const { ticketId } = created.value;
        const same = await svc.update(ticketId, valid({ siteLat: lat, siteLon: lon, customer: "Changed Customer" }));
        expect(same.ok, JSON.stringify({ lat, lon, narrowed })).toBe(true);

        // Changing one coordinate to a value outside the new bounds is rejected on that field.
        const outLat = narrowed.north + 0.5 <= 90 ? narrowed.north + 0.5 : narrowed.south - 0.5;
        const moved = await svc.update(ticketId, valid({ siteLat: outLat, siteLon: lon }));
        expect(moved.ok).toBe(false);
        if (!moved.ok) expect(moved.status === 400 && moved.field).toBe("siteLat");
      },
    ), RUNS);
  });
});
