import { createElement } from "react";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ownsEscape } from "../../src/ui/primitives/Dialog";
import { groupOptions, Select, type SelectOption } from "../../src/ui/primitives/Select";
import { Tabs } from "../../src/ui/primitives/Tabs";

// Regression coverage for the shared primitives that ghostlink-admin-maps changed. The Driver App uses Dialog in
// MenuSheet, AllStatusesSheet and the Route dialog, so the default Dialog must keep its scrolling and size. Radix
// portals render nothing on the server, so the Dialog contract is checked on its stylesheet and its Escape rule.

const css = (path: string) => readFileSync(new URL(`../../src/${path}`, import.meta.url), "utf8");
const rule = (source: string, selector: string) => {
  const start = source.indexOf(`${selector} {`);
  expect(start, `${selector} exists`).toBeGreaterThanOrEqual(0);
  return source.slice(start, source.indexOf("}", start));
};

describe("Dialog", () => {
  const dialog = css("ui/primitives/Dialog.module.css");

  it("keeps the default dialog scrolling inside itself, as MenuSheet, AllStatusesSheet and the Route dialog need", () => {
    const base = rule(dialog, ".content");
    expect(base).toContain("overflow: auto");
    expect(base).toContain("max-height: calc(100vh - var(--space-6))");
    expect(base).toContain("width: min(var(--size-dialog-width)");
  });

  it('gives size="map" the map width and a two-sided margin, and leaves scrolling to the form (Req 22.2, 22.4)', () => {
    const map = rule(dialog, '.content[data-size="map"]');
    expect(map).toContain("width: min(var(--size-dialog-map-width)");
    expect(map).toContain("max-height: calc(100vh - 2 * var(--space-6))");
    expect(map).toContain("overflow: hidden");
    expect(rule(dialog, '.content[data-size="wide"]')).not.toContain("overflow");
  });

  it("leaves Escape to a control that marks data-owns-escape, and to nothing else", () => {
    const pin = { closest: (s: string) => (s === "[data-owns-escape]" ? {} : null) } as unknown as EventTarget;
    const other = { closest: () => null } as unknown as EventTarget;
    expect(ownsEscape(pin)).toBe(true);
    expect(ownsEscape(other)).toBe(false);
    expect(ownsEscape(null)).toBe(false);
    expect(ownsEscape({} as EventTarget)).toBe(false);
  });
});

describe("Select grouping", () => {
  const o = (value: string, group?: string): SelectOption => ({ value, label: value, group });

  it("lists options without a group as one ungrouped run, as before grouping existed", () => {
    expect(groupOptions([o("A"), o("B")])).toEqual([{ label: undefined, options: [o("A"), o("B")] }]);
  });

  it("splits runs at each change of group and keeps the order", () => {
    const runs = groupOptions([o("A"), o("B", "X"), o("C", "X"), o("D", "Y"), o("E")]);
    expect(runs.map((r) => [r.label, r.options.map((x) => x.value)])).toEqual([
      [undefined, ["A"]], ["X", ["B", "C"]], ["Y", ["D"]], [undefined, ["E"]],
    ]);
  });

  it("returns no runs for no options and still renders the trigger", () => {
    expect(groupOptions([])).toEqual([]);
    const html = renderToStaticMarkup(createElement(Select, { options: [o("A", "X")], value: "A", label: "Pick" }));
    expect(html).toContain('role="combobox"');
    expect(html).toContain('aria-label="Pick"');
  });
});

describe("Tabs tab stops", () => {
  it("takes the tab list out of the tab order so the active tab is the one stop (UI-49.3)", () => {
    const tabs = [{ id: "a", label: "A", content: "first" }, { id: "b", label: "B", content: "second" }];
    for (const orientation of ["horizontal", "vertical"] as const) {
      const html = renderToStaticMarkup(createElement(Tabs, { tabs, label: "Parts", orientation }));
      const list = /<div[^>]*role="tablist"[^>]*>/.exec(html)?.[0] ?? "";
      expect(list, orientation).toContain('tabindex="-1"');
      // The list never takes a tab stop of its own, and the visible panel stays the only other stop after the tab.
      expect(html.match(/role="tablist"[^>]*tabindex="-1"/g), orientation).toHaveLength(1);
    }
  });
});

describe("map marker fade", () => {
  it("takes its duration from the motion token in the Console map and in the Pin Picker, so reduced motion has none (Req 49.5)", () => {
    for (const file of ["ui/map/MapControls.module.css", "ui/map/PinPicker.module.css"]) {
      const source = css(file);
      const selector = source.includes('.canvas [class~="maplibregl-marker"]') ? '.canvas [class~="maplibregl-marker"]' : '.frame [class~="maplibregl-marker"]';
      expect(rule(source, selector), file).toContain("transition-duration: var(--motion-slow)");
    }
  });
});
