import { describe, expect, it } from "vitest";
import { DEFAULT_MAP_BOUNDS } from "../../config/map-bounds";
import { formatLatLonDegrees } from "../../src/copy/format";
import {
  attemptPlacePin, clampToBounds, coordLabel, formatCoord, movePin, parseCoord, pinAccessibleName, pinKeyAction,
  pixelStep, project, roundCoord, siteSelection, unproject,
} from "../../src/ui/map/pin-model";

const B = DEFAULT_MAP_BOUNDS;

describe("coordinate text", () => {
  it("formats with six decimals and parses back", () => {
    expect(formatCoord(10.6512)).toBe("10.651200");
    expect(formatCoord(-61.4123)).toBe("-61.412300");
    expect(parseCoord("10.651200")).toBe(10.6512);
    expect(parseCoord(" -61.4123 ")).toBe(-61.4123);
    expect(parseCoord("10.1234567")).toBe(10.123457);
  });

  it("rejects text that is not a plain decimal", () => {
    for (const t of ["", " ", "abc", "1e3", "1,5", "--1", "10.6N", "NaN", "Infinity"]) expect(parseCoord(t), t).toBeNull();
  });

  it("never produces negative zero", () => {
    expect(Object.is(roundCoord(-1e-9), 0)).toBe(true);
    expect(formatCoord(-1e-9)).toBe("0.000000");
  });
});

describe("Web Mercator", () => {
  it("projects the world origin and the centre", () => {
    expect(project({ lat: 0, lon: 0 }, 0)).toEqual({ x: 256, y: 256 });
    expect(project({ lat: 0, lon: -180 }, 3).x).toBe(0);
  });

  it("unproject inverts project", () => {
    const p = { lat: 10.6512, lon: -61.4123 };
    const { x, y } = project(p, 12);
    const back = unproject(x, y, 12);
    expect(back.lat).toBeCloseTo(p.lat, 9);
    expect(back.lon).toBeCloseTo(p.lon, 9);
  });

  it("moves 8 px east at zoom 10 by 8 / (512 * 2^10) of 360 degrees", () => {
    const p = movePin({ lat: 10.5, lon: -61.4 }, 10, 8, 0);
    expect(p.lon - -61.4).toBeCloseTo((8 / (512 * 1024)) * 360, 9);
    expect(p.lat).toBeCloseTo(10.5, 9);
  });
});

describe("steps and keys", () => {
  it("steps 8 px, or 64 px with Shift, and ignores other keys (Req 21.5)", () => {
    expect(pixelStep("ArrowUp", false)).toEqual({ dx: 0, dy: -8 });
    expect(pixelStep("ArrowDown", true)).toEqual({ dx: 0, dy: 64 });
    expect(pixelStep("ArrowLeft", false)).toEqual({ dx: -8, dy: 0 });
    expect(pixelStep("ArrowRight", true)).toEqual({ dx: 64, dy: 0 });
    expect(pixelStep("a", false)).toBeNull();
  });

  it("clamps a move at the north-east corner", () => {
    const corner = { lat: B.north, lon: B.east };
    expect(pinKeyAction("ArrowUp", true, corner, 8, B)).toEqual({ action: "move", pin: corner });
    expect(clampToBounds({ lat: 99, lon: -99 }, B)).toEqual({ lat: B.north, lon: B.west });
  });

  it("maps Escape and unrelated keys", () => {
    expect(pinKeyAction("Escape", false, { lat: 10.5, lon: -61.4 }, 8, B)).toEqual({ action: "escape" });
    expect(pinKeyAction("Enter", false, { lat: 10.5, lon: -61.4 }, 8, B)).toBeNull();
  });
});

describe("attemptPlacePin", () => {
  it("places a point inside, rounded", () => {
    expect(attemptPlacePin({ lat: 10.12345678, lon: -61.5 }, B)).toEqual({ kind: "placed", pin: { lat: 10.123457, lon: -61.5 } });
  });

  it("accepts the edges", () => {
    expect(attemptPlacePin({ lat: B.south, lon: B.west }, B).kind).toBe("placed");
  });

  it("rejects an outside point and returns the current pin", () => {
    const current = { lat: 10.5, lon: -61.4 };
    const r = attemptPlacePin({ lat: 11, lon: -61.4 }, B, current);
    expect(r).toMatchObject({ kind: "rejected", pin: current });
    expect(attemptPlacePin({ lat: B.north + 1e-9, lon: -61.4 }, B).kind).toBe("rejected");
    expect(attemptPlacePin({ lat: Number.NaN, lon: -61.4 }, B, null)).toMatchObject({ kind: "rejected", pin: null });
  });
});

describe("labels and site select", () => {
  it("builds the live region text and accessible name in degrees", () => {
    expect(coordLabel(10.6512, -61.4123)).toBe("Pin at 10.651200\u00A0deg N, 61.412300\u00A0deg W");
    expect(pinAccessibleName(10.6512, -61.4123)).toBe("Site pin at 10.651200\u00A0deg N, 61.412300\u00A0deg W");
    expect(formatLatLonDegrees(-10.5, 61.25)).toBe("10.500000\u00A0deg S, 61.250000\u00A0deg E");
    expect(formatLatLonDegrees(-1e-9, 0)).toBe("0.000000\u00A0deg N, 0.000000\u00A0deg E");
  });

  it("finds a configured site and gives null for CUSTOM or an unknown code", () => {
    const sites = [{ code: "TAPANA_QTZ", name: "Tapana", lat: 10.6, lon: -61.3 }];
    expect(siteSelection(sites, "TAPANA_QTZ")).toBe(sites[0]);
    expect(siteSelection(sites, "CUSTOM")).toBeNull();
    expect(siteSelection(sites, "NOPE")).toBeNull();
  });
});
