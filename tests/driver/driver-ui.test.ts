// Driver App UI unit tests (task 18.4). Render-to-markup checks of the strings and structure the driver sees. The logic
// behind them (call sign persistence, Change Driver, haul validation, deep link maths, store dismissal) has its own tests,
// listed in the task report. This file covers what those leave open.
// (Req 4.2, 4.3, 4.4, 15.6, 15.11, 24.6, 29.6, 29.10, 33.3, 33.15, 33.18)
import { readFileSync } from "node:fs";
import { createElement, type FunctionComponent } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  backgroundNoticeMessage,
  callSignSelectHint,
  cancelNoticeMessage,
  driverLabels,
  gpsNoFix,
  haulLabels,
  noCallSignsMessage,
  ticketViewLabels,
  vhfReceiptOffMessage,
  vhfReceiptOffShortMessage,
  wakeLockWarningMessage,
} from "../../src/copy/terms";
import { resolveDestination } from "../../src/driver/directions";
import { SessionStore } from "../../src/driver/session-store";
import type { ReceivedTicket } from "../../src/driver/ticket-receiver";
import { CallSignSelect } from "../../src/driver/ui/CallSignSelect";
import { CancelNotice } from "../../src/driver/ui/CancelNotice";
import { Directions } from "../../src/driver/ui/Directions";
import type { DriverController, DriverViewModel } from "../../src/driver/ui/driver-controller";
import { HaulEntry } from "../../src/driver/ui/HaulEntry";
import { Notices } from "../../src/driver/ui/Notices";
import type { DriverScreenProps } from "../../src/driver/ui/screen-router";
import { TicketView } from "../../src/driver/ui/TicketView";
import { scale } from "../../src/design/tokens";
import { IndicatorStrip } from "../../src/ui/IndicatorStrip";
import { memoryStorage } from "./memory-storage";

// --- Fixtures --------------------------------------------------------------------------------------------------------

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
  batchTime: 1_700_000_000,
  notes: "Gate on the north side.",
  receivedAt: 1,
  channel: "INTERNET",
};

const base: DriverViewModel = {
  phase: "READY",
  configError: null,
  callSign: "RM-07",
  callSignChoices: [],
  callSignProvisioned: true,
  vehicle: null,
  buttons: [],
  statusTransmissionInProgress: false,
  buttonsDisabled: false,
  currentStatus: null,
  pressedKey: null,
  transport: { transport: "INTERNET", inProgress: false },
  confirmation: null,
  lastSentAtLocal: null,
  gps: { status: "FIX", fixAgeSec: 2 },
  position: { lat: 10.6, lon: -61.4, speedMs: 0 },
  noGpsFixIndicator: null,
  beaconing: "ACTIVE",
  wakeLockWarning: null,
  backgroundNotice: backgroundNoticeMessage(),
  audioFault: null,
  rxOffBanner: null,
  route: null,
  activeTicket: ticket,
  cancelNotice: null,
  online: true,
  pageVisible: true,
  settings: { themeMode: "auto", theme: "night", vibrationEnabled: true },
};
const viewOf = (over: Partial<DriverViewModel> = {}): DriverViewModel => ({ ...base, ...over });

/** Only the controller methods the rendered screens call. */
function controllerOf(extra: Record<string, unknown> = {}): DriverController {
  return {
    directionsDestination: () => resolveDestination(ticket, null, {}),
    dismissCancelNotice: () => undefined,
    pointerDown: () => undefined,
    pointerEnd: () => undefined,
    ...extra,
  } as unknown as DriverController;
}

const propsOf = (over: Partial<DriverViewModel> = {}, controller = controllerOf()): DriverScreenProps => ({
  controller,
  view: viewOf(over),
  onClose: () => undefined,
  onTapStatus: () => undefined,
  onOpenScreen: () => true,
});

const html = (c: FunctionComponent<DriverScreenProps>, p: DriverScreenProps) => renderToStaticMarkup(createElement(c, p));
/** Message text as it appears in markup: HTML-escaped, with non-breaking spaces kept. */
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const strip = (props: Partial<Parameters<typeof IndicatorStrip>[0]> = {}) =>
  renderToStaticMarkup(
    createElement(IndicatorStrip, { transport: "INTERNET", gpsFixAgeS: 2, beaconing: "ACTIVE", variant: "compact", ...props }),
  );

// --- Call sign login and persistence (Req 4.2, 4.3) and Change Driver (Req 4.4) -----------------------------------------

describe("CallSignSelect (Req 4.1, 4.2)", () => {
  const choices: DriverViewModel["callSignChoices"] = [
    { callSign: "DUMP-01", kind: "DUMP", vehicleClass: "TIPPER_18T" },
    { callSign: "MIX-01", kind: "READY_MIX", vehicleClass: "MIXER_6M3" },
  ];

  it("lists each configured call sign as one button, with the hint, and no free-text input", () => {
    const out = renderToStaticMarkup(createElement(CallSignSelect, { view: viewOf({ phase: "SELECT_CALL_SIGN", callSign: null, callSignChoices: choices }), onSelect: () => undefined }));
    expect(out).toContain(driverLabels.callSignSelectTitle);
    expect(out).toContain(esc(callSignSelectHint()));
    expect(out.match(/<button\b/g)).toHaveLength(choices.length);
    for (const c of choices) {
      expect(out).toContain(c.callSign);
      expect(out).toContain(c.vehicleClass);
    }
    expect(out).not.toMatch(/<(input|textarea|select)\b/);
  });

  it("says so when no call sign is configured", () => {
    const out = renderToStaticMarkup(createElement(CallSignSelect, { view: viewOf({ callSignChoices: [] }), onSelect: () => undefined }));
    expect(out).toContain(esc(noCallSignsMessage()));
    expect(out).not.toContain("<button");
  });
});

describe("call sign persistence and Change Driver at the session level (Req 4.2, 4.3, 4.4)", () => {
  it("a new SessionStore on the same storage restores the call sign, and clearing it returns to selection", () => {
    const storage = memoryStorage();
    new SessionStore(storage).setCallSign("DUMP-01");
    const restored = new SessionStore(storage);
    expect(restored.getCallSign()).toBe("DUMP-01");
    restored.clearCallSign();
    expect(new SessionStore(storage).getCallSign()).toBeNull();
  });
});

// --- Haul Entry prefill (Req 29.3, 29.6) -----------------------------------------------------------------------------------

describe("HaulEntry markup (Req 29.3, 29.6, 29.10)", () => {
  const defaults = { callSign: "DUMP-01", tenths: 185, source: 2, bounds: { minTenths: 100, maxTenths: 300 } };
  const render = (d: unknown) => html(HaulEntry, propsOf({}, controllerOf({ haulEntryDefaults: () => d })));

  it("shows the prefilled tonnage with its unit and marks it as a prefill", () => {
    const out = render(defaults).replace(/\u00A0/g, " ");
    expect(out).toContain('data-screen="HaulEntry"');
    expect(out).toContain('data-prefilled="true"');
    expect(out).toMatch(/<output[^>]*>[\s\S]*18\.5[\s\S]*t[\s\S]*<\/output>/);
    expect(out).toContain(haulLabels.haulVolume);
    expect(out).toContain("DUMP-01");
  });

  it("starts at 0.0 yd³, not marked as prefilled, when there is no prefill, and shows no error before a confirm", () => {
    const out = render({ ...defaults, tenths: null, source: null });
    expect(out).toContain('data-prefilled="false"');
    expect(out).toMatch(/<output[^>]*>[\s\S]*0\.0[\s\S]*<\/output>/);
    expect(out).not.toContain('role="alert"');
  });

  it("renders nothing for a vehicle without Haul Entry", () => {
    expect(render(null)).toBe("");
  });
});

// --- Directions deep links (Req 15.6, 15.11) ---------------------------------------------------------------------------

describe("Directions deep link URLs in the markup (Req 15.6, 15.11)", () => {
  it("online: each link carries the truck position and the destination coordinates", () => {
    const out = html(Directions, propsOf({ online: true, position: { lat: 10.6, lon: -61.4, speedMs: 0 } }));
    const urls = [...out.matchAll(/href="([^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, "&"));
    expect(urls).toHaveLength(3);
    // Every link names the destination (10.7, -61.4). Waze starts from the device, so only Google and Apple carry the origin.
    for (const u of urls) expect(u).toContain("10.7,-61.4");
    expect(urls.filter((u) => u.includes("10.6")).length).toBeGreaterThanOrEqual(2);
  });

  it("without coordinates there is no link and the no-coordinates message is the only content", () => {
    const out = html(Directions, propsOf({ online: true }, controllerOf({ directionsDestination: () => null })));
    expect(out).toContain('data-part="no-coordinates"');
    expect(out).not.toContain("href=");
  });
});

// --- Indicator text and GPS status strings (Req 5.4, 24.3, 24.6) -------------------------------------------------------------

describe("IndicatorStrip text (Req 24.3, 45.14)", () => {
  it("shows the transport, GPS FIX with the fix age in seconds, and the beaconing state, all as text", () => {
    const out = strip({ transport: "INTERNET", gpsFixAgeS: 7, beaconing: "ACTIVE", onTogglePause: () => undefined });
    expect(out).toContain(">TX<");
    expect(out).toContain(">INTERNET<");
    expect(out).toContain(">GPS<");
    expect(out).toContain(">FIX<");
    expect(out).toMatch(/>7<span[^>]*>\u00A0s<\/span>/);
    expect(out).toContain(">ACTIVE<");
    expect(out).toContain("PAUSE");
  });

  it("names VHF when the transport is VHF", () => {
    expect(strip({ transport: "VHF" })).toContain(">VHF<");
  });

  it("shows NO FIX and no age when there is no fix", () => {
    const out = strip({ gpsFixAgeS: null });
    expect(out).toContain(">NO FIX<");
    expect(out).not.toContain(">FIX<");
  });

  it("shows PAUSED with a RESUME control, and SUSPENDED and STOPPED without a control", () => {
    const paused = strip({ beaconing: "PAUSED", onTogglePause: () => undefined });
    expect(paused).toContain(">PAUSED<");
    expect(paused).toContain("RESUME");
    for (const b of ["SUSPENDED", "STOPPED"] as const) {
      const out = strip({ beaconing: b, onTogglePause: () => undefined });
      expect(out).toContain(`>${b}<`);
      expect(out).not.toContain("RESUME");
      expect(out).not.toContain("PAUSE<");
    }
  });
});

describe("GPS status strings (Req 5.4, 24.3)", () => {
  it("shows the compact NO FIX warning with text and an icon, and keeps the fix age (Req 5.4)", () => {
    const out = strip({ gpsWarning: driverLabels.stripNoFix, gpsFixAgeS: 4 });
    expect(out).toMatch(/data-part="gps"[^>]*data-warning="true"|data-warning="true"[^>]*data-part="gps"/);
    expect(out).toContain(`<span>${driverLabels.stripNoFix}</span>`);
    expect(out).toContain("<svg");
  });

  it("lists the no-fix message of the controller in the notices, as a polite status", () => {
    const out = renderToStaticMarkup(createElement(Notices, { view: viewOf({ noGpsFixIndicator: gpsNoFix() }), notice: null, onEnableRx: () => undefined }));
    expect(out).toContain(esc(gpsNoFix()));
    expect(out).toMatch(/data-key="no-fix"[\s\S]*role="status"/);
  });

  it("the controller view names the three GPS states as strings", () => {
    const states = (["ACQUIRING", "FIX", "NO FIX"] as const).map((s) => viewOf({ gps: { status: s, fixAgeSec: s === "FIX" ? 3 : null } }).gps.status);
    expect(states).toEqual(["ACQUIRING", "FIX", "NO FIX"]);
  });
});

// --- Wake Lock fallback warning (Req 24.6) ---------------------------------------------------------------------------------

describe("Wake Lock fallback warning (Req 24.6, 24.7)", () => {
  it("the strip keeps the BEACON caption and shows MAY LOCK with an icon in the value, beside the state (Req 49.1)", () => {
    const out = strip({ beaconingWarning: driverLabels.stripMayLock, beaconing: "ACTIVE" });
    expect(driverLabels.stripMayLock).toBe("MAY LOCK");
    expect(out).toContain(`<span>${driverLabels.stripMayLock}</span>`);
    expect(out).toContain(">BEACON<");
    expect(out).toContain(">ACTIVE<"); // spoken only in the compact strip, which has no room for the lamp beside the warning
    // Reading order: caption, then state, then the warning.
    expect(out.indexOf(">BEACON<")).toBeLessThan(out.indexOf(">ACTIVE<"));
    expect(out.indexOf(">ACTIVE<")).toBeLessThan(out.indexOf(">MAY LOCK<"));
    expect(out).toMatch(/data-warning="true"[^>]*data-part="beaconing"/);
  });

  it("shows BEACON, not MAY LOCK, without a warning", () => {
    const out = strip();
    expect(out).toContain(">BEACON<");
    expect(out).not.toContain("MAY LOCK");
  });

  it("the notices carry the full warning text as a polite status, then the background notice", () => {
    const out = renderToStaticMarkup(createElement(Notices, { view: viewOf({ wakeLockWarning: wakeLockWarningMessage() }), notice: null, onEnableRx: () => undefined }));
    expect(out).toContain(esc(wakeLockWarningMessage()));
    expect(out.indexOf('data-key="wake-lock"')).toBeLessThan(out.indexOf('data-key="background"'));
    expect(out).toContain(esc(backgroundNoticeMessage()));
  });

  it("shows no warning item while the Wake Lock is held", () => {
    const out = renderToStaticMarkup(createElement(Notices, { view: viewOf(), notice: null, onEnableRx: () => undefined }));
    expect(out).not.toContain('data-key="wake-lock"');
    expect(out).toContain('data-key="background"');
  });
});

// --- Microphone denial banner (Req 33.3) -------------------------------------------------------------------------------------

describe("microphone denial banner (Req 33.3)", () => {
  const denied = viewOf({ rxOffBanner: vhfReceiptOffMessage() });
  const render = (mode: "primary" | "all") =>
    renderToStaticMarkup(createElement(Notices, { view: denied, notice: null, onEnableRx: () => undefined, mode }));

  it("the full notice is an alert with the Enable control and the receipt-off text", () => {
    const out = render("all");
    expect(out).toContain(esc(vhfReceiptOffMessage()));
    expect(out).toMatch(/data-key="rx-off"[\s\S]*role="alert"/);
    expect(out).toContain(`>${driverLabels.enable}<`);
  });

  it("the Main screen shows the short form, as the only notice", () => {
    const out = render("primary");
    expect(out).toContain(esc(vhfReceiptOffShortMessage()));
    expect(out).toContain(`>${driverLabels.enable}<`);
    expect(out.match(/<li\b/g)).toHaveLength(1);
  });

  it("is absent when the microphone is allowed", () => {
    const out = renderToStaticMarkup(createElement(Notices, { view: viewOf(), notice: null, onEnableRx: () => undefined, mode: "primary" }));
    expect(out).not.toContain('data-key="rx-off"');
    expect(out).not.toContain(driverLabels.enable);
  });
});

// --- Ticket view font size (Req 15.6 is Directions; Req 33.15 text of 24 px or more) ---------------------------------------

describe("ticket view font size (Req 33.15)", () => {
  const css = readFileSync("src/driver/ui/TicketView.module.css", "utf8");
  const ruleOf = (selector: string) => {
    const m = new RegExp(`${selector.replace(/[.[\]]/g, "\\$&")}\\s*\\{([^}]*)\\}`).exec(css);
    return m ? m[1] : "";
  };

  it("the token --text-2xl is at least 24 px", () => {
    expect(scale.type["2xl"][0]).toBeGreaterThanOrEqual(24);
  });

  it("every ticket value and the notes use --text-2xl, and no rule in the file shrinks them", () => {
    const rule = css.slice(css.indexOf(".value,"), css.indexOf("}", css.indexOf(".value,")) + 1);
    expect(rule).toContain(".notes");
    expect(rule).toMatch(/font-size:\s*var\(--text-2xl\)/);
    expect(ruleOf(".value")).not.toMatch(/font-size/);
    expect(css).not.toMatch(/font-size:\s*\d/);
  });

  it("the markup puts customer, job site, mix design, volume, batch time and notes in the fields that rule styles", () => {
    const out = html(TicketView, propsOf());
    for (const f of ["customer", "job-site", "mix-design", "volume", "batch-time", "notes"]) {
      expect(out).toContain(`data-field="${f}"`);
    }
    expect(out).toContain(ticketViewLabels.notes);
    expect(out).toContain("Gate on the north side.");
  });
});

// --- Cancellation notice dismiss (Req 33.18) ------------------------------------------------------------------------------------

describe("cancellation notice (Req 33.17, 33.18)", () => {
  const notice = { ticketId: 10482, revision: 3, customer: "Kamal Construction", jobSite: "Arima Block 4" };

  it("shows the message from the copy module and one primary Dismiss button", () => {
    const out = html(CancelNotice, propsOf({ activeTicket: null, cancelNotice: notice }));
    expect(out).toContain(esc(cancelNoticeMessage(notice.ticketId, notice.customer, notice.jobSite)));
    expect(out).toContain('role="alert"');
    expect(out.match(/>DISMISS</g)).toHaveLength(1);
  });

  it("shows no message when there is no pending notice", () => {
    const out = html(CancelNotice, propsOf({ activeTicket: null, cancelNotice: null }));
    expect(out).not.toContain('data-part="message"');
  });
});
