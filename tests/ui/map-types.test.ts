import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { imageryAttribution, imageryNotice, mapAttribution } from "../../src/copy/terms";
import {
  MAP_TYPES, MAP_TYPE_STORAGE_KEY, attributionFor, availabilityOf, imageryAttributionFor, parseStoredMapType, styleFileFor,
  type MapType,
} from "../../src/ui/map/map-types";

// Pure Map Type helpers (ghostlink-admin-maps task 25.1; Req 16.1-16.3, 17.2-17.4, 18.6-18.8).

describe("Property 18: Stored map type resolves to a valid, available type", () => {
  // Feature: ghostlink-admin-maps, Property 18: Stored map type resolves to a valid, available type
  // **Validates: Requirements 18.6, 18.7, 18.8**
  const raw = fc.oneof(
    fc.constantFrom<unknown>(...MAP_TYPES),
    fc.constantFrom<unknown>("street", "Satellite", "TERRAIN", "", " HYBRID", "HYBRID ", "null"),
    fc.string(),
    fc.constantFrom<unknown>(null, undefined, 0, 1, true, {}, []),
  );
  const availability = fc.record({ SATELLITE: fc.boolean(), HYBRID: fc.boolean() });

  it("is STREET for a value that is not a Map Type or is unavailable, and otherwise the value", () => {
    fc.assert(
      fc.property(raw, availability, (value, flags) => {
        const got = parseStoredMapType(value, flags);
        const named = typeof value === "string" && (MAP_TYPES as readonly string[]).includes(value);
        const usable = named && (value === "STREET" || flags[value as "SATELLITE" | "HYBRID"]);
        expect(got).toBe(usable ? value : "STREET");
        expect(MAP_TYPES).toContain(got);
        if (got !== "STREET") expect(flags[got]).toBe(true);
      }),
      { numRuns: 500 },
    );
  });
});

describe("parseStoredMapType", () => {
  it("starts with the stored type when it is available", () => {
    expect(parseStoredMapType("HYBRID", { SATELLITE: true, HYBRID: true })).toBe("HYBRID");
    expect(parseStoredMapType("SATELLITE", { SATELLITE: true, HYBRID: false })).toBe("SATELLITE");
  });

  it("falls back to STREET for an unavailable or unknown value (Req 18.7)", () => {
    expect(parseStoredMapType("SATELLITE", { SATELLITE: false, HYBRID: false })).toBe("STREET");
    expect(parseStoredMapType("terrain", { SATELLITE: true, HYBRID: true })).toBe("STREET");
    expect(parseStoredMapType(null, { SATELLITE: true, HYBRID: true })).toBe("STREET");
  });

  it("uses the storage key of Req 18.6", () => {
    expect(MAP_TYPE_STORAGE_KEY).toBe("ghostlink_dash_map_type");
  });
});

describe("availabilityOf", () => {
  it("offers both imagery types exactly when the tileset is available", () => {
    expect(availabilityOf({ available: false, reason: "tileset file is missing" })).toEqual({ SATELLITE: false, HYBRID: false });
    expect(availabilityOf(null)).toEqual({ SATELLITE: false, HYBRID: false });
    const on = { available: true as const, bytes: 1, minZoom: 0, maxZoom: 14, bounds: { west: -62, south: 10, east: -61, north: 11 } };
    expect(availabilityOf(on)).toEqual({ SATELLITE: true, HYBRID: true });
  });
});

describe("styleFileFor (Req 17.2-17.4)", () => {
  it("follows the theme for STREET only", () => {
    expect(styleFileFor("STREET", "dash-dark")).toBe("style-dark.json");
    expect(styleFileFor("STREET", "dash-light")).toBe("style-light.json");
    for (const theme of ["dash-dark", "dash-light"] as const) {
      expect(styleFileFor("SATELLITE", theme)).toBe("style-satellite.json");
      expect(styleFileFor("HYBRID", theme)).toBe("style-hybrid.json");
    }
  });
});

describe("attribution (Req 16.1-16.3)", () => {
  const info = (extra: { attribution?: string; period?: string }) =>
    ({ available: true as const, bytes: 1, minZoom: 0, maxZoom: 14, bounds: { west: -62, south: 10, east: -61, north: 11 }, ...extra });

  it("shows the vector attribution on STREET, the imagery attribution on SATELLITE and both on HYBRID", () => {
    const sat = info({ attribution: imageryAttribution([2025]) });
    expect(attributionFor("STREET", sat)).toBe(mapAttribution);
    expect(attributionFor("SATELLITE", sat)).toBe("Contains modified Copernicus Sentinel data 2025");
    const hybrid = attributionFor("HYBRID", sat);
    expect(hybrid).toContain("Contains modified Copernicus Sentinel data 2025");
    expect(hybrid).toContain(mapAttribution);
  });

  it("prefers the metadata text, then the years of the period, then the bare notice", () => {
    expect(imageryAttributionFor(info({ attribution: "Custom text", period: "2024-01-01/2025-03-31" }))).toBe("Custom text");
    expect(imageryAttributionFor(info({ period: "2025-01-01/2025-03-31" }))).toBe("Contains modified Copernicus Sentinel data 2025");
    expect(imageryAttributionFor(info({ period: "2024-11-01/2025-03-31" }))).toBe("Contains modified Copernicus Sentinel data 2024-2025");
    expect(imageryAttributionFor(info({}))).toBe(imageryNotice);
    expect(imageryAttributionFor(null)).toBe(imageryNotice);
  });

  it("names a year for every Map Type that draws imagery when the period is known", () => {
    for (const type of ["SATELLITE", "HYBRID"] as MapType[]) {
      expect(attributionFor(type, info({ period: "2025-01-01/2025-03-31" }))).toMatch(/Copernicus Sentinel data 2025/);
    }
  });
});
