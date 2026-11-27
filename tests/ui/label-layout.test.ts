import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_LABEL_LAYOUT, LABEL_PLATE_PADDING, labelRect, layoutLabels, markerRect, overlaps, plateSize, type LabelItem,
} from "../../src/ui/map/label-layout";
import { LABEL_PRIORITY, labelSize } from "../../src/ui/map/map-controller";

// **Validates: Requirements 47.3, 47.4, 49.4**
const item = (key: string, x: number, y: number, over: Partial<LabelItem> = {}): LabelItem => ({
  key, x, y, half: 14, width: 60, height: 16, priority: LABEL_PRIORITY.truck, ...over,
});

describe("layoutLabels", () => {
  it("keeps the natural position under the marker when nothing is near", () => {
    expect(layoutLabels([item("DUMP-01", 200, 200)]).get("DUMP-01")).toBe("below");
  });

  it("moves a label off its natural position when a neighbour is close, and still shows both", () => {
    const sides = layoutLabels([item("A", 200, 200), item("B", 230, 200)]);
    expect(sides.get("A")).not.toBeNull();
    expect(sides.get("B")).not.toBeNull();
    expect([sides.get("A"), sides.get("B")]).not.toEqual(["below", "below"]);
  });

  it("hides the label of a truck stacked exactly on another with no free side", () => {
    const items = [item("A", 200, 200), item("B", 200, 200), item("C", 200, 200), item("D", 200, 200), item("E", 200, 200)];
    const sides = layoutLabels(items);
    const shown = [...sides.values()].filter((s) => s !== null);
    expect(shown.length).toBeGreaterThan(0);
    expect(shown.length).toBeLessThan(items.length);
  });

  it("keeps the label of a NO CONTACT truck when stacked trucks leave room for only some labels", () => {
    const plain = ["A", "B", "C", "D"].map((k) => item(k, 200, 200));
    const lost = item("Z-LOST", 200, 200, { priority: LABEL_PRIORITY.noContact, height: 32 });
    const sides = layoutLabels([...plain, lost]);
    expect(sides.get("Z-LOST")).not.toBeNull();
    expect(plain.some((p) => sides.get(p.key) === null)).toBe(true);
  });

  it("does not depend on the order of the items", () => {
    const items = [item("A", 100, 100), item("B", 110, 120), item("C", 120, 100), item("D", 90, 130)];
    expect([...layoutLabels(items)]).toEqual([...layoutLabels([...items].reverse())].sort(([a], [b]) => items.findIndex((i) => i.key === a) - items.findIndex((i) => i.key === b)));
  });

  it("estimates label size from the longest line and the line count", () => {
    const one = labelSize(["DUMP-01"]);
    const two = labelSize(["DUMP-01", "NO CONTACT 14:32"]);
    expect(two.width).toBeGreaterThan(one.width);
    expect(two.height).toBe(one.height * 2);
  });
});

describe("Feature: radio-kiro, label collision (task 20.2)", () => {
  const items = fc.array(
    fc.record({
      x: fc.integer({ min: 0, max: 600 }),
      y: fc.integer({ min: 0, max: 400 }),
      width: fc.integer({ min: 30, max: 190 }),
      height: fc.constantFrom(16, 32),
      priority: fc.integer({ min: 0, max: 4 }),
    }),
    { minLength: 1, maxLength: 25 },
  ).map((rows) => rows.map((r, i): LabelItem => ({ key: `K${i}`, half: 14, ...r })));

  it("never places two labels over each other or a label over another marker shape", () => {
    fc.assert(
      fc.property(items, (list) => {
        const sides = layoutLabels(list);
        expect(sides.size).toBe(list.length);
        const placed = list.flatMap((i) => {
          const side = sides.get(i.key);
          return side ? [{ item: i, rect: labelRect(i, side) }] : [];
        });
        for (let a = 0; a < placed.length; a++) {
          for (let b = a + 1; b < placed.length; b++) {
            if (overlaps(placed[a].rect, placed[b].rect)) return false;
          }
          for (const other of list) {
            if (other.key !== placed[a].item.key && overlaps(placed[a].rect, markerRect(other))) return false;
          }
        }
        return true;
      }),
      { numRuns: 200 },
    );
  });

  it("keeps the label of an isolated marker", () => {
    fc.assert(
      fc.property(fc.integer({ min: 100, max: 500 }), fc.integer({ min: 100, max: 300 }), (x, y) => {
        return layoutLabels([item("ONE", x, y)]).get("ONE") === "below";
      }),
      { numRuns: 100 },
    );
    expect(DEFAULT_LABEL_LAYOUT.pad).toBeGreaterThan(0);
  });
});

describe("layoutLabels: essential labels, bounds and blocked areas", () => {
  it("places an essential label over marker shapes when every side hits one, never over another label", () => {
    const cover = item("COVER", 200, 200, { half: 300, priority: LABEL_PRIORITY.quarry });
    const nc = item("NC", 200, 200, { priority: LABEL_PRIORITY.noContact, width: 110, height: 32 });
    expect(layoutLabels([cover, nc]).get("NC")).toBeNull();
    expect(layoutLabels([cover, { ...nc, essential: true }]).get("NC")).not.toBeNull();
    // A second essential label cannot take the place of the first.
    const sides = layoutLabels([cover, { ...nc, essential: true }, { ...nc, key: "NC2", essential: true }]);
    expect([sides.get("NC"), sides.get("NC2")].filter((s) => s !== null).length).toBeGreaterThan(0);
    expect(sides.get("NC")).not.toBe(sides.get("NC2"));
  });
  it("keeps labels inside the bounds and off blocked areas (controls, attribution)", () => {
    const bounds = { left: 0, top: 0, right: 400, bottom: 300 };
    expect(layoutLabels([item("EDGE", 10, 150, { width: 100 })], { ...DEFAULT_LABEL_LAYOUT, bounds }).get("EDGE")).toBe("right");
    const blocked = [{ left: 0, top: 160, right: 400, bottom: 300 }];
    const sides = layoutLabels([item("C", 200, 150)], { ...DEFAULT_LABEL_LAYOUT, bounds, blocked });
    expect(sides.get("C")).not.toBe("below");
  });
});

// **Validates: Requirements 19.3, 19.5**
describe("label plates on imagery", () => {
  it("adds the plate padding on every side and leaves the street size unchanged", () => {
    const text = labelSize(["DUMP-01", "NO CONTACT 14:32"]);
    expect(labelSize(["DUMP-01", "NO CONTACT 14:32"], false)).toEqual(text);
    const plate = labelSize(["DUMP-01", "NO CONTACT 14:32"], true);
    expect(LABEL_PLATE_PADDING).toBeGreaterThan(0);
    expect(plate.width).toBe(text.width + 2 * LABEL_PLATE_PADDING);
    expect(plate.height).toBe(text.height + 2 * LABEL_PLATE_PADDING);
    expect(plateSize(text, false)).toBe(text);
  });

  it("moves a label that fits beside a neighbour as bare text but not as a plate", () => {
    // The labels are 60 wide and sit 66 apart, so the text blocks clear each other but the plates would touch.
    const bare = [item("A", 200, 200, { half: 4 }), item("B", 266, 200, { half: 4 })];
    const plated = bare.map((i) => ({ ...i, ...plateSize(i, true) }));
    const bareSides = layoutLabels(bare);
    const platedSides = layoutLabels(plated);
    expect([bareSides.get("A"), bareSides.get("B")]).toEqual(["below", "below"]);
    expect([platedSides.get("A"), platedSides.get("B")]).not.toEqual(["below", "below"]);
  });

  it("never lets two plates, or a plate and another marker, overlap", () => {
    const rows = fc.array(
      fc.record({
        x: fc.integer({ min: 0, max: 600 }),
        y: fc.integer({ min: 0, max: 400 }),
        chars: fc.integer({ min: 4, max: 24 }),
        lines: fc.constantFrom(1, 2),
        priority: fc.integer({ min: 0, max: 4 }),
      }),
      { minLength: 1, maxLength: 25 },
    ).map((list) => list.map((r, i): LabelItem => ({
      key: `P${i}`, half: 14, x: r.x, y: r.y, priority: r.priority,
      ...labelSize(Array.from({ length: r.lines }, () => "X".repeat(r.chars)), true),
    })));
    fc.assert(
      fc.property(rows, (list) => {
        const sides = layoutLabels(list);
        const plates = list.flatMap((i) => {
          const side = sides.get(i.key);
          return side ? [{ item: i, rect: labelRect(i, side) }] : [];
        });
        for (let a = 0; a < plates.length; a++) {
          for (let b = a + 1; b < plates.length; b++) {
            if (overlaps(plates[a].rect, plates[b].rect)) return false;
          }
          for (const other of list) {
            if (other.key !== plates[a].item.key && overlaps(plates[a].rect, markerRect(other))) return false;
          }
        }
        return true;
      }),
      { numRuns: 200 },
    );
  });
});
