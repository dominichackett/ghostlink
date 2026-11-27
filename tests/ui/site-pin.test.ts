import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DEFAULT_MAP_BOUNDS } from "../../config/map-bounds";
import { createPinAnnouncer, PIN_ANNOUNCE_DELAY_MS, type PinTimers } from "../../src/ui/map/pin-announcer";
import { pixelStep, project, type PinPoint } from "../../src/ui/map/pin-model";
import { handleSitePinKey, SitePin, type PinKeyEvent, type SitePinProps } from "../../src/ui/map/SitePin";

// Component tests without jsdom: render to markup and call the pure key handler. Focus moving to the latitude field and
// the live region text in a real browser are covered by tests/e2e/dashboard/ticket-pin.spec.ts (task 29.6).

const B = DEFAULT_MAP_BOUNDS;

/** Manual clock for the announcer. */
function fakeTimers() {
  let now = 0;
  let nextId = 1;
  const pending = new Map<number, { at: number; fn: () => void }>();
  const timers: PinTimers = {
    set: (fn, ms) => {
      const id = nextId++;
      pending.set(id, { at: now + ms, fn });
      return id;
    },
    clear: (h) => void pending.delete(h as number),
  };
  const advance = (ms: number) => {
    now += ms;
    for (const [id, t] of [...pending]) {
      if (t.at <= now) {
        pending.delete(id);
        t.fn();
      }
    }
  };
  return { timers, advance };
}

const key = (k: string, shiftKey = false): PinKeyEvent & { prevented: boolean } => {
  const e = { key: k, shiftKey, prevented: false, preventDefault: () => void (e.prevented = true) };
  return e;
};

function harness(start: PinPoint = { lat: 10.5, lon: -61.4 }, zoom = 12) {
  const clock = fakeTimers();
  const log = { pins: [] as PinPoint[], escapes: 0, said: [] as string[] };
  let pin = start;
  const announcer = createPinAnnouncer((t) => log.said.push(t), PIN_ANNOUNCE_DELAY_MS, clock.timers);
  const props = (): Omit<SitePinProps, "announceDelayMs"> => ({
    lat: pin.lat, lon: pin.lon, zoom, bounds: B,
    onMove: (p) => { pin = p; log.pins.push(p); },
    onEscape: () => void log.escapes++,
    onAnnounce: (t) => log.said.push(t),
  });
  return { clock, log, announcer, press: (e: PinKeyEvent) => handleSitePinKey(e, props(), announcer), pin: () => pin };
}

describe("SitePin markup", () => {
  const render = (lat = 10.6512, lon = -61.4123) =>
    renderToStaticMarkup(createElement(SitePin, {
      lat, lon, zoom: 12, bounds: B, onMove: () => undefined, onEscape: () => undefined, onAnnounce: () => undefined,
    }));

  it("is a focusable button with the coordinates in its name and the visible text Site (Req 21.7)", () => {
    const html = render();
    expect(html).toContain('role="button"');
    expect(html).toContain('tabindex="0"');
    expect(html).toContain('aria-label="Site pin at 10.651200\u00A0deg N, 61.412300\u00A0deg W"');
    expect(html).toMatch(/>Site<\/span>/);
  });

  it("updates the accessible name with the position", () => {
    expect(render(10.7, -61.5)).toContain("10.700000\u00A0deg N, 61.500000\u00A0deg W");
  });

  it("draws both rings, the registry glyph and a shape no other marker has", () => {
    const html = render();
    expect(html).toContain('data-ring="outer"');
    expect(html).toContain('data-ring="inner"');
    expect(html).toContain('data-glyph="pin-crosshair"');
    expect(html).toContain('data-site-shape="crosshair"');
    expect(html).toContain("aria-hidden");
  });

  it("uses the shared marker styles and only token values", () => {
    const css = readFileSync("src/ui/map/Markers.module.css", "utf8");
    const rule = css.slice(css.indexOf(".site-pin:focus-visible"), css.indexOf("}", css.indexOf(".site-pin:focus-visible")));
    expect(rule).toContain("var(--color-focus)");
    expect(css.slice(css.indexOf(".site-pin {"), css.indexOf("}", css.indexOf(".site-pin {")))).toContain("var(--size-row-compact)");
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(/i);
  });
});

describe("SitePin key handling", () => {
  it("moves by the pure model's step for each arrow key and Shift (Req 21.5)", () => {
    const h = harness();
    const start = h.pin();
    h.press(key("ArrowRight"));
    const a = project(start, 12);
    const b = project(h.pin(), 12);
    // The new position is rounded to 6 decimals (about 0.002 px at zoom 12), so compare to 0.05 px.
    expect(b.x - a.x).toBeCloseTo(pixelStep("ArrowRight", false)!.dx, 1);
    const mid = h.pin();
    h.press(key("ArrowDown", true));
    expect(project(h.pin(), 12).y - project(mid, 12).y).toBeCloseTo(64, 1);
  });

  it("prevents default for handled keys and ignores others and modified keys", () => {
    const h = harness();
    const arrow = key("ArrowUp");
    expect(h.press(arrow)).toBe(true);
    expect(arrow.prevented).toBe(true);
    const tab = key("Tab");
    expect(h.press(tab)).toBe(false);
    expect(tab.prevented).toBe(false);
    expect(h.press({ ...key("ArrowUp"), ctrlKey: true })).toBe(false);
  });

  it("calls onEscape for Escape and does not move the pin (Req 21.6)", () => {
    const h = harness();
    const before = h.pin();
    expect(h.press(key("Escape"))).toBe(true);
    expect(h.log.escapes).toBe(1);
    expect(h.pin()).toEqual(before);
  });

  it("keeps the pin inside the bounds at an edge", () => {
    const h = harness({ lat: B.north, lon: B.east });
    h.press(key("ArrowUp", true));
    h.press(key("ArrowRight", true));
    expect(h.pin()).toEqual({ lat: B.north, lon: B.east });
  });

  it("announces once, 500 ms after the last key press (Req 21.8)", () => {
    const h = harness();
    h.press(key("ArrowLeft"));
    h.clock.advance(300);
    h.press(key("ArrowLeft"));
    h.clock.advance(499);
    expect(h.log.said).toEqual([]);
    h.clock.advance(1);
    expect(h.log.said).toHaveLength(1);
    expect(h.log.said[0]).toMatch(/^Pin at \d+\.\d{6}\u00A0deg N, \d+\.\d{6}\u00A0deg W$/);
    h.clock.advance(1000);
    expect(h.log.said).toHaveLength(1);
  });

  it("does not announce a pending move after cancel", () => {
    const h = harness();
    h.press(key("ArrowLeft"));
    h.announcer.cancel();
    h.clock.advance(1000);
    expect(h.log.said).toEqual([]);
  });
});
