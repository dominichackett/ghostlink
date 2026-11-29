// Markup that a screen reader depends on (Req 49.1): live regions, screen headings, page titles, toggle names.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { driverDocumentTitle, driverLabels, driverScreenNames } from "../../src/copy/terms";
import { DUMP_BUTTONS } from "../../src/driver/button-set";
import type { DriverController, DriverViewModel, StatusButtonView } from "../../src/driver/ui/driver-controller";
import { Main } from "../../src/driver/ui/Main";
import { StatusDock } from "../../src/driver/ui/StatusDock";
import { ThemeToggle } from "../../src/ui/ThemeToggle";

const KEYS = ["LOADED", "EN_ROUTE", "DUMPED_AT_HOPPER", "RETURNING"] as const;
const buttons = DUMP_BUTTONS.map(
  (code, i): StatusButtonView => ({ code, key: KEYS[i] as StatusButtonView["key"], label: KEYS[i].replace(/_/g, " ") }),
);

const view = (over: Partial<DriverViewModel> = {}): DriverViewModel =>
  ({
    phase: "READY",
    callSign: "DUMP-01",
    callSignProvisioned: true,
    buttons,
    buttonsDisabled: false,
    currentStatus: buttons[0],
    pressedKey: null,
    confirmation: null,
    transport: { transport: "INTERNET", inProgress: false },
    gps: { status: "FIX", fixAgeSec: 2 },
    beaconing: "ACTIVE",
    wakeLockWarning: null,
    noGpsFixIndicator: null,
    activeTicket: null,
    route: null,
    online: true,
    settings: { themeMode: "auto", theme: "night", vibrationEnabled: true },
    ...over,
  }) as unknown as DriverViewModel;

const controller = { pointerDown: () => undefined, pointerEnd: () => undefined } as unknown as DriverController;

describe("status dock live regions (Req 49.1)", () => {
  const regions = (html: string) => {
    const status = /<p[^>]*role="status"[^>]*>([^<]*)<\/p>/.exec(html);
    const alert = /<p[^>]*role="alert"[^>]*>([^<]*)<\/p>/.exec(html);
    return { status: status?.[1], alert: alert?.[1] };
  };
  const dock = (over: { notice?: string | null; confirmation?: { text: string } | null }) =>
    renderToStaticMarkup(
      createElement(StatusDock, {
        controller,
        view: view({ confirmation: over.confirmation as DriverViewModel["confirmation"] }),
        notice: over.notice ?? null,
      }),
    );

  it("always renders one polite and one assertive region, so a text change is announced and no role changes", () => {
    for (const html of [dock({}), dock({ notice: "Status LOADED was not sent." }), dock({ confirmation: { text: "SENT: LOADED / VHF" } })]) {
      expect(html.match(/role="status"/g)).toHaveLength(1);
      expect(html.match(/role="alert"/g)).toHaveLength(1);
    }
  });

  it("puts a confirmation in the polite region and leaves the assertive one empty", () => {
    expect(regions(dock({ confirmation: { text: "SENT: LOADED / VHF" } }))).toEqual({ status: "SENT: LOADED / VHF", alert: "" });
  });

  it("puts a failure in the assertive region and leaves the polite one empty", () => {
    const r = regions(dock({ notice: "Status LOADED was not sent. Tap the status again.", confirmation: { text: "SENT: EN ROUTE / VHF" } }));
    expect(r).toEqual({ status: "", alert: "Status LOADED was not sent. Tap the status again." });
  });
});

describe("theme toggle name (Req 49.1)", () => {
  const toggle = (app: "driver" | "dashboard", theme: "driver-day" | "driver-night" | "dash-dark" | "dash-light") =>
    renderToStaticMarkup(createElement(ThemeToggle, { app, theme, onThemeChange: () => undefined }));

  it("names the control with the current theme, and the name contains the visible text", () => {
    expect(toggle("driver", "driver-night")).toContain('aria-label="Theme: NIGHT"');
    expect(toggle("driver", "driver-day")).toContain('aria-label="Theme: DAY"');
    expect(toggle("dashboard", "dash-dark")).toContain('aria-label="Theme: DARK"');
    expect(toggle("dashboard", "dash-light")).toContain('aria-label="Theme: LIGHT"');
    expect(toggle("driver", "driver-night")).toContain(">NIGHT<");
  });

  it("does not add a pressed state to a name that already states the theme", () => {
    expect(toggle("driver", "driver-night")).not.toContain("aria-pressed");
  });
});

describe("screen headings and page titles (Req 49.1)", () => {
  it("Main has an h1 that can take focus, named for the screen", () => {
    const html = renderToStaticMarkup(
      createElement(Main, {
        controller,
        view: view(),
        router: { has: () => false, open: () => false },
        notice: null,
        onTapStatus: () => undefined,
      }),
    );
    expect(html).toMatch(new RegExp(`<h1 tabindex="-1"[^>]*position:absolute[^>]*>${driverScreenNames.Main}</h1>`));
    expect(html.match(/<h1/g)).toHaveLength(1);
  });

  it("the page title is the screen name, then the app name", () => {
    expect(driverDocumentTitle(driverScreenNames.HaulEntry)).toBe("Haul entry, GhostLink");
    expect(driverDocumentTitle(driverScreenNames.PourEntry)).toBe("Pour complete, GhostLink");
  });

  it("names every Driver screen", () => {
    expect(Object.keys(driverScreenNames).sort()).toEqual(
      ["AudioFault", "CallSignSelect", "CancelNotice", "Directions", "HaulEntry", "Main", "NoTicketNotice", "PlantPicker", "PourEntry", "Startup", "TicketView"],
    );
    expect(driverDocumentTitle(driverScreenNames.PlantPicker)).toBe("Select plant, GhostLink");
  });

  it("the Route dialog close control is named for the route, not the menu", () => {
    expect(driverLabels.routeClose).toBe("Close route");
    expect(driverLabels.routeClose).not.toBe(driverLabels.menuClose);
  });
});
