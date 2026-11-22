import { describe, it, expect } from "vitest";
import fc from "fast-check";
import {
  LOAD_STATUS_VISUALS, SEVERITY_VISUALS, DELIVERY_VISUALS, NO_CONTACT_VISUAL,
  type StatusVisual,
} from "../../src/design/status";
import { isIconId } from "../../src/ui/icons/registry";

const ALL: Array<[string, StatusVisual]> = [
  ...Object.entries(LOAD_STATUS_VISUALS).map(([k, v]): [string, StatusVisual] => [`load:${k}`, v]),
  ...Object.entries(SEVERITY_VISUALS).map(([k, v]): [string, StatusVisual] => [`severity:${k}`, v]),
  ...Object.entries(DELIVERY_VISUALS).map(([k, v]): [string, StatusVisual] => [`delivery:${k}`, v]),
  ["no-contact", NO_CONTACT_VISUAL],
];

describe("status visuals", () => {
  // Feature: radio-kiro, Property 57: Every status maps to a unique colour, icon and label
  // **Validates: Requirements 6.3, 44.3, 48.3**
  it("Feature: radio-kiro, Property 57: Every status maps to a unique colour, icon and label", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: ALL.length - 1 }),
        fc.integer({ min: 0, max: ALL.length - 1 }),
        (i, j) => {
          fc.pre(i !== j);
          const a = ALL[i][1];
          const b = ALL[j][1];
          expect(a.colorToken).not.toBe(b.colorToken);
          expect(a.iconId).not.toBe(b.iconId);
          expect(a.label).not.toBe(b.label);
          expect(a.labelKey).not.toBe(b.labelKey);
        },
      ),
      { numRuns: 200 },
    );
  });

  it("every status icon is in the icon registry", () => {
    for (const [name, v] of ALL) expect(isIconId(v.iconId), name).toBe(true);
  });
});
