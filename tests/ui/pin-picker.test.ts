import { describe, expect, it } from "vitest";
import { DEFAULT_MAP_BOUNDS } from "../../config/map-bounds";
import { applySite, clearPin, emptyFormValues, siteChoiceAfterEdit, withCoordinates } from "../../src/dashboard/panels/ticket-form-model";
import { parsePickerSites } from "../../src/dashboard/panels/ticket-config";
import { pinPickerLabels } from "../../src/copy/terms";
import { createFrameThrottle, type FrameScheduler } from "../../src/ui/map/frame-throttle";
import { pointInView } from "../../src/ui/map/map-controller";
import type { PinTimers } from "../../src/ui/map/pin-announcer";
import {
  CUSTOM_SITE, PIN_FIELD_DEBOUNCE_MS, createFieldSync, fieldSyncAction, pickerSiteViews, pinFromFields, siteSelectOptions,
  type PickerSite,
} from "../../src/ui/map/pin-picker-model";
import { siteSelection } from "../../src/ui/map/pin-model";
import { groupOptions } from "../../src/ui/primitives/Select";

const B = DEFAULT_MAP_BOUNDS;
const SITES: PickerSite[] = [
  { code: "TAPANA", name: "Tapana Quarry", lat: 10.7117, lon: -61.2419, kind: "quarry" },
  { code: "CONCRETE_PLANT_1", name: "Concrete Plant 1", lat: 10.6602, lon: -61.5115, kind: "plant" },
  { code: "P_COUVA", name: "Couva Depot", lat: 10.41, lon: -61.46, kind: "pour" },
];

/** A manual clock for the debounce. */
function clock() {
  let now = 0;
  const tasks: Array<{ at: number; fn: () => void; id: number }> = [];
  let next = 1;
  const timers: PinTimers = {
    set: (fn, ms) => { const id = next++; tasks.push({ at: now + ms, fn, id }); return id; },
    clear: (h) => { const i = tasks.findIndex((t) => t.id === h); if (i >= 0) tasks.splice(i, 1); },
  };
  const advance = (ms: number) => {
    now += ms;
    for (const t of tasks.filter((x) => x.at <= now).sort((a, b) => a.at - b.at)) {
      tasks.splice(tasks.indexOf(t), 1);
      t.fn();
    }
  };
  return { timers, advance };
}

describe("field to pin sync (Req 21.10, 21.11)", () => {
  it("applies the last values 300 ms after the last edit", () => {
    const c = clock();
    const seen: Array<[string, string]> = [];
    const sync = createFieldSync((a, b) => seen.push([a, b]), PIN_FIELD_DEBOUNCE_MS, c.timers);
    expect(PIN_FIELD_DEBOUNCE_MS).toBe(300);
    sync.push("10.5", "-61.4");
    c.advance(200);
    sync.push("10.55", "-61.4");
    c.advance(200);
    expect(seen).toEqual([]);
    c.advance(100);
    expect(seen).toEqual([["10.55", "-61.4"]]);
  });

  it("cancel drops a pending edit", () => {
    const c = clock();
    const seen: unknown[] = [];
    const sync = createFieldSync((a, b) => seen.push([a, b]), 300, c.timers);
    sync.push("10.5", "-61.4");
    sync.cancel();
    c.advance(1000);
    expect(seen).toEqual([]);
  });

  it("moves for valid values inside the bounds, removes for two empty fields, keeps otherwise", () => {
    expect(fieldSyncAction("10.5", "-61.4", B)).toEqual({ kind: "move", pin: { lat: 10.5, lon: -61.4 } });
    expect(fieldSyncAction("", " ", B)).toEqual({ kind: "remove" });
    expect(fieldSyncAction("10.5", "", B)).toEqual({ kind: "keep" });
    expect(fieldSyncAction("abc", "-61.4", B)).toEqual({ kind: "keep" });
    expect(fieldSyncAction("11.9", "-61.4", B)).toEqual({ kind: "keep" });
    expect(pinFromFields("91", "0")).toBeNull();
  });
});

describe("frame throttle (Req 21.3)", () => {
  it("calls once per frame with the latest value and drops the rest on cancel", () => {
    const queue: Array<() => void> = [];
    const frames: FrameScheduler = { request: (fn) => queue.push(fn), cancel: () => queue.splice(0) };
    const seen: number[] = [];
    const t = createFrameThrottle<number>((v) => seen.push(v), frames);
    for (let i = 0; i < 50; i += 1) t.push(i);
    expect(queue).toHaveLength(1);
    queue.shift()!();
    expect(seen).toEqual([49]);
    t.push(60);
    t.cancel();
    expect(queue).toHaveLength(0);
    expect(seen).toEqual([49]);
  });
});

describe("Site select (Req 21.12-21.14, 21.16)", () => {
  it("lists Custom location, then quarries, plants and saved sites with group headings", () => {
    const options = siteSelectOptions(SITES);
    expect(options.map((o) => o.label)).toEqual(["Custom location", "Tapana Quarry", "Concrete Plant 1", "Couva Depot"]);
    expect(options.map((o) => o.group)).toEqual([undefined, pinPickerLabels.groupQuarries, pinPickerLabels.groupPlants, pinPickerLabels.groupSaved]);
    expect(groupOptions(options).map((r) => r.label)).toEqual([undefined, "Quarries", "Plants", "Saved pour sites"]);
  });

  it("a site fills both fields at 6 decimals and the name only when the job site is empty", () => {
    const site = siteSelection(SITES, "TAPANA")!;
    const empty = applySite(emptyFormValues(0), site);
    expect(empty).toMatchObject({ siteLat: "10.711700", siteLon: "-61.241900", jobSite: "Tapana Quarry" });
    const named = applySite({ ...emptyFormValues(0), jobSite: "Mine" }, site);
    expect(named.jobSite).toBe("Mine");
    expect(applySite({ ...emptyFormValues(0), jobSite: "  " }, site).jobSite).toBe("Tapana Quarry");
  });

  it("any further edit resets the choice, and Clear pin empties the fields only", () => {
    expect(siteChoiceAfterEdit()).toBe(CUSTOM_SITE);
    const v = { ...emptyFormValues(0), jobSite: "Mine", siteLat: "10.5", siteLon: "-61.4" };
    expect(clearPin(v)).toEqual({ ...v, siteLat: "", siteLon: "" });
    expect(withCoordinates(v, "10.600000", "-61.300000")).toMatchObject({ siteLat: "10.600000", siteLon: "-61.300000" });
  });

  it("reference markers carry the site names and no truck", () => {
    const views = pickerSiteViews(SITES);
    expect(views.map((v) => v.key)).toEqual(["quarry:TAPANA", "plant:CONCRETE_PLANT_1", "pour:P_COUVA"]);
    expect(views[0]!.lngLat).toEqual([-61.2419, 10.7117]);
  });

  it("reads the sites from the config body: quarries, plants, then saved sites by name", () => {
    const sites = parsePickerSites({
      loadingSites: { TAPANA: {} },
      sites: { TAPANA: { name: "Tapana Quarry", lat: 10.7, lon: -61.2 }, PLANT: { name: "Plant", lat: 10.6, lon: -61.5 }, BAD: { name: "x" } },
      savedSites: { B: { name: "Zed", lat: 10.4, lon: -61.4 }, A: { name: "Alpha", lat: 10.5, lon: -61.4 } },
    });
    expect(sites.map((s) => [s.name, s.kind])).toEqual([["Tapana Quarry", "quarry"], ["Plant", "plant"], ["Alpha", "pour"], ["Zed", "pour"]]);
  });
});

describe("pointInView", () => {
  it("is false within the margin of the edge", () => {
    expect(pointInView({ x: 200, y: 150 }, 400, 300)).toBe(true);
    expect(pointInView({ x: 10, y: 150 }, 400, 300)).toBe(false);
    expect(pointInView({ x: 200, y: 290 }, 400, 300)).toBe(false);
  });
});
