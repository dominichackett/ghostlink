import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mapTypeAnnouncement, mapTypeUnavailableDescription } from "../../src/copy/terms";
import { labelSize } from "../../src/ui/map/map-controller";
import {
  getMapTypeState, resetMapTypeStore, setStoredMapType, subscribeMapTypes,
} from "../../src/ui/map/map-type-store";
import { MAP_TYPE_STORAGE_KEY, parseStoredMapType } from "../../src/ui/map/map-types";
import { MapTypeControl, mapTypeOptions, nextRadioIndex } from "../../src/ui/map/MapTypeControl";

// Map Type Control (ghostlink-admin-maps task 25.6; Req 18.1-18.5, 18.8, 18.12, 19.5). The Vitest environment is Node, so
// the markup is rendered to a string and the key handling and the store are tested as the pure functions they use.
// Real focus movement, the tab order and the live region are asserted in tests/e2e/dashboard/map-types.spec.ts.

const noop = () => undefined;
const missing = { SATELLITE: false, HYBRID: false };
const present = { SATELLITE: true, HYBRID: true };
const render = (value: "STREET" | "SATELLITE" | "HYBRID", availability = present, reason?: string) =>
  renderToStaticMarkup(createElement(MapTypeControl, { value, availability, reason, onChange: noop }));

describe("MapTypeControl markup", () => {
  it("is a radiogroup named Map type with one radio per type and visible labels (Req 18.1, 18.2)", () => {
    const html = render("STREET");
    expect(html).toContain('role="radiogroup"');
    expect(html).toContain('aria-label="Map type"');
    expect(html.match(/role="radio"/g)).toHaveLength(3);
    for (const label of ["Street", "Satellite", "Hybrid"]) expect(html).toContain(`<span>${label}</span>`);
    expect(html).not.toContain("not installed");
  });

  it("exposes the selected radio through aria-checked (Req 18.2)", () => {
    const html = render("HYBRID");
    const radios = html.split("<button").slice(1);
    expect(radios).toHaveLength(3);
    expect(radios.map((r) => /aria-checked="(true|false)"/.exec(r)?.[1])).toEqual(["false", "false", "true"]);
  });

  it("uses the compact ToggleGroup, whose items are 32 px (Req 18.5, 18.12)", () => {
    expect(render("STREET").match(/data-size="compact"/g)).toHaveLength(4);
  });

  it("has a polite live region that is empty until the type changes (Req 18.4)", () => {
    const html = render("STREET");
    expect(html).toMatch(/<span[^>]*role="status"[^>]*aria-live="polite"[^>]*><\/span>|<span[^>]*aria-live="polite"[^>]*role="status"[^>]*><\/span>/);
    expect(mapTypeAnnouncement("Satellite")).toBe("Map type: Satellite");
  });
});

describe("unavailable Map Types (Req 18.8)", () => {
  const html = render("STREET", missing, "tileset file is missing");
  const buttons = html.split("<button").slice(1).map((b) => b.slice(0, b.indexOf("</button>")));
  const of = (label: string) => buttons.find((b) => b.includes(`<span>${label}</span>`)) ?? "";

  it("shows `not installed` on Satellite and Hybrid, not on Street", () => {
    expect(of("Satellite")).toContain("not installed");
    expect(of("Hybrid")).toContain("not installed");
    expect(of("Street")).not.toContain("not installed");
  });

  it("keeps them focusable: aria-disabled, never disabled, still in the roving focus order", () => {
    for (const label of ["Satellite", "Hybrid"]) {
      const b = of(label);
      expect(b).toContain('aria-disabled="true"');
      expect(b).not.toMatch(/\sdisabled(=|\s|>)/);
      expect(b).toMatch(/tabindex="-?\d"/);
    }
    expect(of("Street")).not.toContain("aria-disabled");
  });

  it("describes the missing tileset and names npm run map:imagery, outside the accessible name", () => {
    const sat = of("Satellite");
    const id = /aria-describedby="([^"]+)"/.exec(sat)?.[1];
    expect(id).toBeTruthy();
    const description = new RegExp(`id="${id}"[^>]*>([^<]*)<`).exec(html)?.[1] ?? "";
    expect(description).toBe(mapTypeUnavailableDescription("tileset file is missing"));
    expect(description).toContain("npm run map:imagery");
    expect(description).toContain("missing on the server");
    // The description is a sibling of the button, so it is not read as part of the radio's name.
    expect(sat).not.toContain(description);
  });

  it("builds options with the state only on the types that are missing", () => {
    expect(mapTypeOptions(missing).map((o) => !!o.unavailable)).toEqual([false, true, true]);
    expect(mapTypeOptions(present).map((o) => !!o.unavailable)).toEqual([false, false, false]);
    expect(mapTypeOptions({ SATELLITE: true, HYBRID: false }).map((o) => !!o.unavailable)).toEqual([false, false, true]);
  });
});

describe("arrow, Home and End keys (Req 18.3)", () => {
  it("moves to the next or previous radio and wraps at both ends", () => {
    expect(nextRadioIndex("ArrowRight", 0, 3)).toBe(1);
    expect(nextRadioIndex("ArrowDown", 1, 3)).toBe(2);
    expect(nextRadioIndex("ArrowRight", 2, 3)).toBe(0);
    expect(nextRadioIndex("ArrowLeft", 1, 3)).toBe(0);
    expect(nextRadioIndex("ArrowUp", 0, 3)).toBe(2);
  });

  it("goes to the first or last radio with Home and End and ignores other keys", () => {
    expect(nextRadioIndex("Home", 2, 3)).toBe(0);
    expect(nextRadioIndex("End", 0, 3)).toBe(2);
    for (const key of ["Tab", "Enter", " ", "a", "PageDown"]) expect(nextRadioIndex(key, 1, 3)).toBeNull();
  });
});

describe("map type store: persistence round trip through localStorage (Req 18.6, 18.7, 18.13)", () => {
  const data = new Map<string, string>();
  const fake = {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  };
  const globals = globalThis as { localStorage?: unknown };
  let saved: unknown;
  beforeEach(() => {
    saved = globals.localStorage;
    globals.localStorage = fake;
    data.clear();
    resetMapTypeStore();
  });
  afterEach(() => {
    globals.localStorage = saved;
    resetMapTypeStore();
  });

  it("writes the selected type under ghostlink_dash_map_type and reads it back", () => {
    expect(getMapTypeState().stored).toBeNull();
    setStoredMapType("HYBRID");
    expect(data.get(MAP_TYPE_STORAGE_KEY)).toBe("HYBRID");
    expect(getMapTypeState().stored).toBe("HYBRID");
    expect(parseStoredMapType(getMapTypeState().stored, present)).toBe("HYBRID");
  });

  it("keeps the stored value when the type is unavailable and starts with STREET (Req 18.7)", () => {
    data.set(MAP_TYPE_STORAGE_KEY, "SATELLITE");
    const { stored } = getMapTypeState();
    expect(parseStoredMapType(stored, missing)).toBe("STREET");
    expect(data.get(MAP_TYPE_STORAGE_KEY)).toBe("SATELLITE");
  });

  it("gives a stable snapshot until something changes, and tells subscribers about a change", () => {
    const first = getMapTypeState();
    expect(getMapTypeState()).toBe(first);
    let calls = 0;
    const off = subscribeMapTypes(() => { calls += 1; });
    setStoredMapType("SATELLITE");
    expect(calls).toBe(1);
    expect(getMapTypeState()).not.toBe(first);
    off();
    setStoredMapType("STREET");
    expect(calls).toBe(1);
  });
});

describe("label size on imagery (Req 19.5)", () => {
  it("adds the plate padding to every side only on imagery", () => {
    const bare = labelSize(["DUMP-01"]);
    const plated = labelSize(["DUMP-01"], true);
    expect(plated.width).toBeGreaterThan(bare.width);
    expect(plated.height).toBeGreaterThan(bare.height);
  });
});
