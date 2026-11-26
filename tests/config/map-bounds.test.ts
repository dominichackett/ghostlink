import { describe, expect, it } from "vitest";
import { DEFAULT_MAP_BOUNDS, boundsMessage, inBounds } from "../../config/map-bounds";

const b = DEFAULT_MAP_BOUNDS;

describe("DEFAULT_MAP_BOUNDS (Req 7.9)", () => {
  it("holds the basemap bounding box", () => {
    expect({ ...b }).toEqual({ west: -61.95, south: 10.03, east: -60.89, north: 10.85 });
  });
});

describe("inBounds (Req 20.1)", () => {
  it("accepts an interior point", () => {
    expect(inBounds(10.5, -61.4, b)).toBe(true);
  });

  it("accepts every exact edge and corner (inclusive)", () => {
    expect(inBounds(b.south, -61.4, b)).toBe(true);
    expect(inBounds(b.north, -61.4, b)).toBe(true);
    expect(inBounds(10.5, b.west, b)).toBe(true);
    expect(inBounds(10.5, b.east, b)).toBe(true);
    expect(inBounds(b.south, b.west, b)).toBe(true);
    expect(inBounds(b.north, b.east, b)).toBe(true);
  });

  it("rejects points just beyond each edge", () => {
    expect(inBounds(10.029999, -61.4, b)).toBe(false);
    expect(inBounds(10.850001, -61.4, b)).toBe(false);
    expect(inBounds(10.5, -61.950001, b)).toBe(false);
    expect(inBounds(10.5, -60.889999, b)).toBe(false);
  });

  it("rejects non-finite values", () => {
    expect(inBounds(Number.NaN, -61.4, b)).toBe(false);
    expect(inBounds(10.5, Number.NaN, b)).toBe(false);
    expect(inBounds(Number.POSITIVE_INFINITY, -61.4, b)).toBe(false);
  });

  it("uses the bounds it is given", () => {
    const custom = { west: -62, south: 9, east: -60, north: 11 };
    expect(inBounds(9.5, -61.99, custom)).toBe(true);
    expect(inBounds(9.5, -61.99, b)).toBe(false);
  });
});

describe("boundsMessage (Req 20.1, 20.3)", () => {
  it("names the latitude field, range in degrees and the action", () => {
    expect(boundsMessage("latitude", b)).toBe(
      "Latitude is outside the map bounds. Enter a latitude from 10.03 to 10.85 degrees.",
    );
  });

  it("names the longitude field, range in degrees and the action", () => {
    expect(boundsMessage("longitude", b)).toBe(
      "Longitude is outside the map bounds. Enter a longitude from -61.95 to -60.89 degrees.",
    );
  });

  it("follows the bounds passed in", () => {
    expect(boundsMessage("latitude", { west: -62, south: 9, east: -60, north: 11 })).toContain("from 9 to 11 degrees");
  });
});
