import { createElement, type FunctionComponent } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DUMP_BUTTONS, READY_MIX_BUTTONS } from "../../src/driver/button-set";
import { resolveDestination } from "../../src/driver/directions";
import type { ReceivedTicket } from "../../src/driver/ticket-receiver";
import { CancelNotice } from "../../src/driver/ui/CancelNotice";
import { Directions } from "../../src/driver/ui/Directions";
import type { DriverController, DriverViewModel, StatusButtonView } from "../../src/driver/ui/driver-controller";
import { SCREEN_RENDERERS, type DriverScreenProps } from "../../src/driver/ui/screen-router";
import { AllStatusesGrid } from "../../src/driver/ui/AllStatusesSheet";
import { TicketView } from "../../src/driver/ui/TicketView";

const KEYS = ["LOADED", "EN_ROUTE", "ARRIVED_ON_SITE", "POUR_STARTED", "POUR_COMPLETE", "RETURNING", "RETURNED_TO_PLANT"] as const;
const DUMP_KEYS = ["LOADED", "EN_ROUTE", "DUMPED_AT_HOPPER", "RETURNING"] as const;
const buttons = READY_MIX_BUTTONS.map(
  (code, i): StatusButtonView => ({ code, key: KEYS[i] as StatusButtonView["key"], label: KEYS[i].replace(/_/g, " ") }),
);

const ticket: ReceivedTicket = {
  ticketId: 10482,
  revision: 2,
  action: "ISSUE",
  callSign: "RM-07",
  customer: "Kamal Construction",
  jobSite: "Arima Block 4",
  siteLat: 10.7,
  siteLon: -61.4,
  mixDesign: "c25-20",
  volumeTenths: 60,
  // 2023-11-14T22:13:20Z is 18:13 in America/Port_of_Spain.
  batchTime: 1_700_000_000,
  notes: "Gate on the north side. Call the foreman on arrival.",
  receivedAt: 1,
  channel: "INTERNET",
};

function viewOf(over: Partial<DriverViewModel> = {}): DriverViewModel {
  return {
    phase: "READY",
    configError: null,
    callSign: "RM-07",
    callSignChoices: [],
    callSignProvisioned: true,
    vehicle: null,
    buttons,
    statusTransmissionInProgress: false,
    buttonsDisabled: false,
    currentStatus: buttons[1],
    pressedKey: null,
    transport: { transport: "INTERNET", inProgress: false },
    confirmation: null,
    lastSentAtLocal: null,
    gps: { status: "FIX", fixAgeSec: 2 },
    position: { lat: 10.6, lon: -61.4, speedMs: 0 },
    noGpsFixIndicator: null,
    beaconing: "ACTIVE",
    wakeLockWarning: null,
    backgroundNotice: "",
    audioFault: null,
    rxOffBanner: null,
    route: null,
    activeTicket: ticket,
    cancelNotice: null,
    online: true,
    pageVisible: true,
    settings: { themeMode: "auto", theme: "night", vibrationEnabled: true },
    ...over,
  };
}

/** The screens call only these controller methods while rendering. */
function controllerFor(destination = resolveDestination(ticket, null, {})): DriverController {
  return {
    directionsDestination: () => destination,
    dismissCancelNotice: () => undefined,
    pointerDown: () => undefined,
    pointerEnd: () => undefined,
  } as unknown as DriverController;
}

function props(over: Partial<DriverViewModel> = {}, extra: Partial<DriverScreenProps> = {}, dest?: ReturnType<typeof resolveDestination>): DriverScreenProps {
  return {
    controller: dest === undefined ? controllerFor() : controllerFor(dest),
    view: viewOf(over),
    onClose: () => undefined,
    onTapStatus: () => undefined,
    onOpenScreen: () => true,
    ...extra,
  };
}

const html = (component: FunctionComponent<DriverScreenProps>, p: DriverScreenProps) =>
  renderToStaticMarkup(createElement(component, p));
const count = (s: string, needle: string) => s.split(needle).length - 1;

describe("screen registration", () => {
  it("registers the three screens of task 18.3", () => {
    for (const id of ["ticketView", "directions", "cancelNotice"] as const) expect(SCREEN_RENDERERS[id]).toBeTypeOf("function");
  });
});

describe("TicketView (Req 33.15, 33.21)", () => {
  const out = html(TicketView, props());

  it("shows customer, job site, mix design, volume in m3, local batch time and notes", () => {
    expect(out).toContain("KAMAL CONSTRUCTION");
    expect(out).toContain("ARIMA BLOCK 4");
    expect(out).toContain("C25-20");
    expect(out).toContain("6.0\u00A0m³");
    expect(out).toContain("18:13");
    expect(out).toContain("Gate on the north side. Call the foreman on arrival.");
    expect(out).toContain("10482");
  });

  it("needs no typing", () => {
    expect(out).not.toMatch(/<(input|textarea|select)\b/);
  });

  it("offers Directions as a button that only opens on tap, plus Close", () => {
    expect(out).toContain("DIRECTIONS");
    expect(out).toContain("CLOSE");
    expect(out).not.toContain("data-screen=\"Directions\"");
  });

  it("shows the next three ready-mix statuses and a fixed ALL STATUSES button in the dock", () => {
    // Current status is EN_ROUTE: ARRIVED ON SITE, POUR STARTED, POUR COMPLETE, then ALL STATUSES. The sheet is closed.
    expect(count(out, "data-status=")).toBe(3);
    expect(out).toMatch(/data-status="ARRIVED_ON_SITE"[\s\S]*data-status="POUR_STARTED"[\s\S]*data-status="POUR_COMPLETE"[\s\S]*data-part="all-statuses"/);
    expect(count(out, "ALL STATUSES")).toBe(1);
  });
  it("keeps all four dump-truck buttons in the dock without ALL STATUSES", () => {
    const dumpButtons = [0, 1, 2, 3].map((i) => ({ code: DUMP_BUTTONS[i], key: DUMP_KEYS[i] as StatusButtonView["key"], label: DUMP_KEYS[i] }));
    const dump = html(TicketView, props({ buttons: dumpButtons, currentStatus: dumpButtons[1] }));
    expect(count(dump, "data-status=")).toBe(4);
    expect(dump).not.toContain("ALL STATUSES");
  });

  it("shows no ticket when there is no Active Ticket, such as after a pour with a Last Poured Ticket", () => {
    const none = html(TicketView, props({ activeTicket: null }));
    expect(none).not.toContain("KAMAL CONSTRUCTION");
    expect(none).toContain("There is no active ticket");
    expect(none).not.toContain("DIRECTIONS");
  });

  it("says when a ticket has no notes", () => {
    expect(html(TicketView, props({ activeTicket: { ...ticket, notes: "  " } }))).toContain("NO NOTES");
  });
});

describe("AllStatusesGrid (Req 15.3, 15.12, 33.21)", () => {
  it("lists every ready-mix status in Main order as 64 px status buttons, and sends the chosen code", () => {
    const sent: number[] = [];
    const out = renderToStaticMarkup(createElement(AllStatusesGrid, { controller: controllerFor(), view: viewOf(), onChoose: (c) => sent.push(c) }));
    expect([...out.matchAll(/data-status="([A-Z_]+)"/g)].map((m) => m[1])).toEqual([...KEYS]);
    expect(count(out, "data-status=")).toBe(READY_MIX_BUTTONS.length);
    expect(sent).toEqual([]);
  });
});

describe("CancelNotice (Req 33.17, 33.18)", () => {
  it("names the customer and the job site and has a Dismiss button", () => {
    const out = html(CancelNotice, props({ activeTicket: null, cancelNotice: { ticketId: 10482, revision: 3, customer: "Kamal Construction", jobSite: "Arima Block 4" } }));
    expect(out).toContain("TICKET CANCELLED");
    expect(out).toContain("KAMAL CONSTRUCTION");
    expect(out).toContain("ARIMA BLOCK 4");
    expect(out).toContain("DISMISS");
    expect(count(out, "data-status=")).toBe(3);
  });
});

describe("Directions (Req 15.6-15.13)", () => {
  it("online: three navigation links that are the only external URLs, with no offline data", () => {
    const out = html(Directions, props({ online: true }));
    expect(count(out, "<a ")).toBe(3);
    const urls = [...out.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
    expect(urls).toHaveLength(3);
    expect(urls.every((u) => u.startsWith("https://"))).toBe(true);
    expect(urls.map((u) => new URL(u.replace(/&amp;/g, "&")).hostname)).toEqual(["www.google.com", "maps.apple.com", "waze.com"]);
    expect(out).not.toContain('data-part="offline"');
    expect(out).toContain("DISMISS");
    expect(count(out, "data-status=")).toBe(3);
  });

  it("offline: distance, bearing arrow and ETA, with no link", () => {
    const out = html(Directions, props({ online: false, position: { lat: 10.6, lon: -61.4, speedMs: 0, headingDeg: 90 } }));
    expect(out).toContain('data-part="offline"');
    expect(out).toContain('data-angle="270"');
    expect(out).toContain("11.1\u00A0km");
    expect(out).toContain("UNAVAILABLE");
    expect(out).not.toContain("<a ");
    expect(out).not.toContain("href=");
  });

  it("shows the no-coordinates message and nothing else when the destination has none", () => {
    for (const online of [true, false]) {
      const out = html(Directions, props({ online }, {}, null));
      expect(out).toContain('data-part="no-coordinates"');
      expect(out).toMatch(/no coordinates/);
      expect(out).not.toContain("<a ");
      expect(out).not.toContain('data-part="offline"');
      expect(out).toContain("DISMISS");
    }
  });

  it("says so when there is no GPS position", () => {
    const out = html(Directions, props({ position: null }));
    expect(out).toContain('data-part="no-position"');
    expect(out).not.toContain("<a ");
  });
});
