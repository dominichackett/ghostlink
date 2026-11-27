import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { DEFAULT_MAP_BOUNDS, inBounds } from "../../config/map-bounds";
import {
  attemptPlacePin, clampToBounds, formatCoord, movePin, parseCoord, pixelStep, project, roundCoord, stepPin,
  type PinPoint,
} from "../../src/ui/map/pin-model";

const B = DEFAULT_MAP_BOUNDS;
const RUNS = { numRuns: 200 };

const inside = fc.record({
  lat: fc.double({ min: B.south, max: B.north, noNaN: true }),
  lon: fc.double({ min: B.west, max: B.east, noNaN: true }),
});
const ARROWS = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"] as const;

describe("pin-model properties", () => {
  it("Feature: ghostlink-admin-maps, Property 21: Pin coordinate round trip", () => {
    // **Validates: Requirements 21.17**
    fc.assert(
      fc.property(
        fc.double({ min: -90, max: 90, noNaN: true }),
        fc.double({ min: -180, max: 180, noNaN: true }),
        (lat, lon) => {
          const pLat = parseCoord(formatCoord(lat));
          const pLon = parseCoord(formatCoord(lon));
          expect(pLat).toBe(roundCoord(lat));
          expect(pLon).toBe(roundCoord(lon));
          // Independent of roundCoord: within half a unit of the sixth decimal.
          expect(Math.abs((pLat as number) - lat)).toBeLessThanOrEqual(5e-7 + 1e-9);
          expect(Math.abs((pLon as number) - lon)).toBeLessThanOrEqual(5e-7 + 1e-9);
          expect(formatCoord(lat)).toMatch(/^-?\d+\.\d{6}$/);
        },
      ),
      RUNS,
    );
  });

  it("Feature: ghostlink-admin-maps, Property 19: Pin movement is clamped to the Map Bounds", () => {
    // **Validates: Requirements 21.5**
    const moves = fc.array(fc.record({ key: fc.constantFrom(...ARROWS), shift: fc.boolean() }), { minLength: 1, maxLength: 40 });
    fc.assert(
      fc.property(inside, fc.integer({ min: 0, max: 18 }), moves, (start, zoom, seq) => {
        let pin: PinPoint = start;
        for (const { key, shift } of seq) {
          const step = pixelStep(key, shift)!;
          expect(Math.abs(step.dx) + Math.abs(step.dy)).toBe(shift ? 64 : 8);

          // An unclamped step moves the screen position by exactly the step.
          const raw = movePin(pin, zoom, step.dx, step.dy);
          if (inBounds(raw.lat, raw.lon, B)) {
            const a = project(pin, zoom);
            const b = project(raw, zoom);
            expect(b.x - a.x).toBeCloseTo(step.dx, 3);
            expect(b.y - a.y).toBeCloseTo(step.dy, 3);
          }

          const next = stepPin(pin, zoom, key, shift, B)!;
          expect(inBounds(next.lat, next.lon, B)).toBe(true);
          expect(next).toEqual(clampToBounds(next, B));
          pin = next;
        }
      }),
      RUNS,
    );
  });

  it("Feature: ghostlink-admin-maps, Property 20: A click or tap outside the Map Bounds leaves the pin unchanged", () => {
    // **Validates: Requirements 21.9**
    const outside = fc
      .record({
        lat: fc.double({ min: -90, max: 90, noNaN: true }),
        lon: fc.double({ min: -180, max: 180, noNaN: true }),
      })
      .filter((p) => !inBounds(p.lat, p.lon, B));
    const current = fc.option(inside, { nil: null });
    fc.assert(
      fc.property(outside, current, (point, pin) => {
        const before = pin === null ? null : { ...pin };
        const result = attemptPlacePin(point, B, pin);
        expect(result.kind).toBe("rejected");
        if (result.kind === "rejected") {
          expect(result.pin).toBe(pin);
          expect(result.announcement).toContain("outside the map bounds");
        }
        expect(pin).toEqual(before);
      }),
      RUNS,
    );
  });
});
