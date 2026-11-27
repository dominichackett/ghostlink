import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { settingsLabels } from "../../src/copy/terms";
import { ConsoleHeader } from "../../src/dashboard/console/ConsoleHeader";
import { SETTINGS_PATH } from "../../src/dashboard/console/shortcuts";
import { IconLink } from "../../src/ui/icons/IconLink";
import { ICON_IDS } from "../../src/ui/icons/registry";
import { Tabs } from "../../src/ui/primitives/Tabs";
import { ToggleGroup } from "../../src/ui/primitives/ToggleGroup";
import { SHORTCUTS } from "../../src/ui/alerts/shortcuts";
import { ShortcutTable } from "../../src/ui/alerts/ShortcutHelp";

// Primitive additions of ghostlink-admin-maps task 17.2 and the console link and shortcut of task 17.5.

const options = [
  { value: "STREET", label: "Street" },
  { value: "SATELLITE", label: "Satellite", unavailable: { description: "No satellite imagery is installed. Run npm run map:imagery." } },
  { value: "HYBRID", label: "Hybrid" },
];

describe("ToggleGroup", () => {
  const html = renderToStaticMarkup(createElement(ToggleGroup, { options, value: "STREET", onValueChange: () => undefined, label: "Map type", size: "compact" }));

  it("renders a radio group with a radio for each option (Req 18.2)", () => {
    expect(html).toContain('role="radiogroup"');
    expect(html.match(/role="radio"/g)).toHaveLength(3);
    expect(html).toContain('aria-label="Map type"');
  });

  it("marks an unavailable option aria-disabled with its description, without disabling it", () => {
    const sat = html.split("<button").find((part) => part.includes(">Satellite<")) ?? "";
    expect(sat).toContain('aria-disabled="true"');
    expect(sat).toContain('data-unavailable="true"');
    expect(sat).not.toMatch(/\sdisabled(=|\s|>)/);
    const id = /aria-describedby="([^"]+)"/.exec(sat)?.[1];
    expect(id).toBeTruthy();
    expect(html).toContain(`id="${id}"`);
    expect(html).toContain("Run npm run map:imagery.");
    // The other options carry no such attributes.
    expect(html.match(/aria-disabled/g)).toHaveLength(1);
  });

  it("has the compact size on the group and its items", () => {
    expect(html.match(/data-size="compact"/g)).toHaveLength(4);
    const normal = renderToStaticMarkup(createElement(ToggleGroup, { options, value: "STREET", onValueChange: () => undefined, label: "Map type" }));
    expect(normal).not.toContain("data-size");
  });
});

describe("Tabs", () => {
  const tabs = [{ id: "a", label: "A", content: "first" }, { id: "b", label: "B", content: "second" }];

  it("renders a vertical list for the Settings navigation", () => {
    const html = renderToStaticMarkup(createElement(Tabs, { tabs, label: "Configuration parts", orientation: "vertical" }));
    expect(html).toContain('data-orientation="vertical"');
    expect(html).toContain('aria-orientation="vertical"');
    expect(html).toContain('aria-label="Configuration parts"');
  });

  it("stays horizontal by default", () => {
    const html = renderToStaticMarkup(createElement(Tabs, { tabs, label: "Logs" }));
    expect(html).toContain('data-orientation="horizontal"');
  });
});

describe("icons", () => {
  it("has the settings icon and the icons of the Accounts section in the registry", () => {
    for (const id of ["settings", "users", "log-out", "key-round", "trash-2", "copy"]) expect(ICON_IDS, id).toContain(id);
  });

  it("gives an icon link its label as the accessible name", () => {
    const html = renderToStaticMarkup(createElement(IconLink, { href: "/x", icon: "settings", label: "Settings" }));
    expect(html).toContain('aria-label="Settings"');
    expect(html).toContain('href="/x"');
    expect(html).toContain("<svg");
  });
});

describe("console link and shortcut to Settings (Req 10.1)", () => {
  it("shows a Settings link in the console header that leads to /dashboard/settings", () => {
    const html = renderToStaticMarkup(createElement(ConsoleHeader, {
      nowMs: Date.parse("2025-03-12T18:32:07Z"), online: true, lastUpdateMs: null,
      radio: { tone: "neutral", label: "RADIO OFF" }, txStation: { tone: "neutral", label: "TX STATION: NONE" }, txRole: "none",
      theme: "dash-dark", onThemeChange: () => undefined, onOpenShortcuts: () => undefined,
    } as never));
    expect(SETTINGS_PATH).toBe("/dashboard/settings");
    expect(html).toMatch(/<a[^>]*href="\/dashboard\/settings"/);
    expect(html).toContain(`aria-label="${settingsLabels.openSettings}"`);
    expect(html).toContain('aria-keyshortcuts=","');
  });

  it("lists the comma shortcut in the shared list and so in the help table", () => {
    const entry = SHORTCUTS.find((s) => s.id === "open-settings");
    expect(entry).toMatchObject({ keys: ",", action: "Open Settings", match: [","], owner: "console" });
    const table = renderToStaticMarkup(createElement(ShortcutTable));
    expect(table).toContain('data-shortcut="open-settings"');
    expect(table).toContain("<kbd");
    expect(table).toContain(">,</kbd>");
    expect(table).toContain("Open Settings");
  });
});
