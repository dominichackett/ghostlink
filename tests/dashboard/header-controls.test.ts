import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MIC_DENIED_MESSAGE, MIC_RETRY_LABEL } from "../../src/copy/radio-receiver";
import { ConsoleHeader, type ConsoleHeaderProps } from "../../src/dashboard/console/ConsoleHeader";
import {
  listenControlView, RADIO_LISTEN_STORAGE_KEY, RadioListenController, requestTransmitStation, TRANSMIT_STATION_PATH,
  type ListenStorage,
} from "../../src/dashboard/console/header-controls";
import { radioLamp, txStationLamp } from "../../src/dashboard/console/header-status";
import { RadioReceiver, type ReceiverModem } from "../../src/dashboard/radio-receiver";
import type { ModemHostListeners, ModemResult } from "../../src/modem/modem-host";
import { ICON_IDS } from "../../src/ui/icons/registry";

class MemoryStorage implements ListenStorage {
  readonly map = new Map<string, string>();
  getItem = (k: string) => this.map.get(k) ?? null;
  setItem = (k: string, v: string) => void this.map.set(k, v);
  removeItem = (k: string) => void this.map.delete(k);
}

class FakeModem implements ReceiverModem {
  results: ModemResult[] = [{ ok: true }];
  starts = 0;
  stops = 0;
  listeners: ModemHostListeners = {};
  startRx = async (): Promise<ModemResult> => {
    this.starts += 1;
    return this.results.length > 1 ? (this.results.shift() as ModemResult) : this.results[0];
  };
  stopRx = () => { this.stops += 1; };
  setListeners = (l: ModemHostListeners) => { this.listeners = l; };
}

function makeReceiver(modem = new FakeModem()) {
  const receiver = new RadioReceiver({
    modem,
    fetch: async () => ({ status: 200, ok: true }),
    report: () => true,
  });
  return { receiver, modem };
}

describe("LISTEN control (Req 2.1, 2.6, 6.9)", () => {
  it("does not start the receiver by itself, and starts it from the click", async () => {
    const { receiver, modem } = makeReceiver();
    const control = new RadioListenController(receiver, new MemoryStorage());
    expect(modem.starts).toBe(0);
    expect(receiver.getSnapshot().state).toBe("off");
    await control.listen();
    expect(modem.starts).toBe(1);
    expect(receiver.getSnapshot().state).toBe("listening");
  });

  it("shows the microphone error with RETRY when access is denied, and RETRY can recover", async () => {
    const modem = new FakeModem();
    modem.results = [{ ok: false, reason: "PERMISSION_DENIED", detail: "denied" }, { ok: true }];
    const { receiver } = makeReceiver(modem);
    const control = new RadioListenController(receiver, new MemoryStorage());
    await control.listen();
    const snap = receiver.getSnapshot();
    expect(snap.state).toBe("denied");
    const view = listenControlView(snap.state, control.getSnapshot(), snap.error);
    expect(view).toMatchObject({ action: "retry", label: MIC_RETRY_LABEL, error: MIC_DENIED_MESSAGE });
    expect(control.getSnapshot()).toBe(false); // a refused microphone is not remembered as listening
    await control.listen(); // RETRY
    expect(receiver.getSnapshot().state).toBe("listening");
    expect(modem.starts).toBe(2);
  });

  it("remembers the choice in storage and offers one resume prompt on a later visit without starting", async () => {
    const storage = new MemoryStorage();
    const first = makeReceiver();
    await new RadioListenController(first.receiver, storage).listen();
    expect(storage.map.get(RADIO_LISTEN_STORAGE_KEY)).toBe("1");

    const later = makeReceiver();
    const control = new RadioListenController(later.receiver, storage);
    expect(control.getSnapshot()).toBe(true);
    expect(later.modem.starts).toBe(0); // no auto-start
    const snap = later.receiver.getSnapshot();
    expect(listenControlView(snap.state, control.getSnapshot(), snap.error)).toMatchObject({ action: "resume", label: "RESUME LISTENING" });
    await control.listen();
    expect(later.receiver.getSnapshot().state).toBe("listening");
  });

  it("stops the receiver and forgets the choice", async () => {
    const storage = new MemoryStorage();
    const { receiver, modem } = makeReceiver();
    const control = new RadioListenController(receiver, storage);
    let notified = 0;
    control.subscribe(() => { notified += 1; });
    await control.listen();
    control.stop();
    expect(modem.stops).toBe(1);
    expect(receiver.getSnapshot().state).toBe("off");
    expect(storage.map.has(RADIO_LISTEN_STORAGE_KEY)).toBe(false);
    expect(control.getSnapshot()).toBe(false);
    expect(notified).toBe(2); // remembered, then forgotten
    expect(listenControlView("off", control.getSnapshot(), null)).toMatchObject({ action: "listen", label: "LISTEN" });
  });

  it("works without storage", async () => {
    const { receiver } = makeReceiver();
    const control = new RadioListenController(receiver, null);
    await control.listen();
    expect(receiver.getSnapshot().state).toBe("listening");
    expect(control.getSnapshot()).toBe(true);
  });

  it("maps every receiver state to exactly one control with a registered icon", () => {
    for (const state of ["off", "starting", "listening", "denied", "fault"] as const) {
      for (const remembered of [false, true]) {
        const v = listenControlView(state, remembered, { message: "m", retryLabel: "RETRY" });
        expect(ICON_IDS).toContain(v.icon);
        expect(v.label.length).toBeGreaterThan(0);
      }
    }
    expect(listenControlView("starting", false, null).disabled).toBe(true);
    expect(listenControlView("listening", false, null).action).toBe("stop");
  });

  it("shows the busy state on the radio lamp only while listening", () => {
    expect(radioLamp("listening", true)).toEqual({ label: "RADIO BUSY", tone: "warn" });
    expect(radioLamp("listening", false)).toEqual({ label: "RADIO LISTENING", tone: "ok" });
    expect(radioLamp("off", true).label).toBe("RADIO OFF");
  });
});

describe("Transmit Station request (Req 32.8)", () => {
  it("sends PUT with the session id and the wanted state to the GhostLink server", async () => {
    const calls: { url: string; init: { method: string; headers: Record<string, string>; body: string } }[] = [];
    const deps = { fetch: async (url: string, init: { method: "PUT"; headers: Record<string, string>; body: string }) => { calls.push({ url, init }); return { ok: true }; } };
    expect(await requestTransmitStation(deps, "c12", true)).toBe(true);
    expect(await requestTransmitStation(deps, "c12", false)).toBe(true);
    expect(calls[0].url).toBe(TRANSMIT_STATION_PATH);
    expect(calls[0].url.startsWith("/")).toBe(true); // same origin only
    expect(calls.map((c) => JSON.parse(c.init.body))).toEqual([{ sessionId: "c12", enabled: true }, { sessionId: "c12", enabled: false }]);
    expect(calls[0].init.method).toBe("PUT");
  });

  it("returns false without a session, on a refusal and on a network error", async () => {
    expect(await requestTransmitStation({ fetch: async () => ({ ok: true }) }, null, true)).toBe(false);
    expect(await requestTransmitStation({ fetch: async () => ({ ok: false }) }, "c1", true)).toBe(false);
    expect(await requestTransmitStation({ fetch: async () => { throw new Error("offline"); } }, "c1", true)).toBe(false);
  });
});

describe("console header markup (Req 32.8, 32.10)", () => {
  const base = (over: Partial<ConsoleHeaderProps> = {}): ConsoleHeaderProps => ({
    nowMs: Date.parse("2025-03-12T18:32:07.000Z"),
    online: true,
    lastUpdateMs: null,
    radio: radioLamp("off"),
    txStation: txStationLamp("none"),
    txRole: "none",
    onTransmitRequest: async () => true,
    listen: { view: listenControlView("off", false, null), onListen: () => undefined, onStop: () => undefined },
    theme: "dash-dark",
    onThemeChange: () => undefined,
    onOpenShortcuts: () => undefined,
    ...over,
  });
  const html = (over?: Partial<ConsoleHeaderProps>) => renderToStaticMarkup(createElement(ConsoleHeader, base(over)));

  it("shows the TRANSMIT toggle unpressed for none and other-browser, pressed for this-browser", () => {
    for (const role of ["none", "other-browser"] as const) {
      const h = html({ txRole: role, txStation: txStationLamp(role) });
      expect(h).toMatch(/aria-pressed="false"[^>]*>(?:(?!<\/button>).)*TRANSMIT/s);
    }
    const mine = html({ txRole: "this-browser", txStation: txStationLamp("this-browser") });
    expect(mine).toMatch(/aria-pressed="true"[^>]*>(?:(?!<\/button>).)*TRANSMIT/s);
    expect(mine).toContain("TX STATION: THIS BROWSER");
  });

  it("disables the toggle without a sync session and omits it without a handler", () => {
    expect(html({ transmitAvailable: false })).toMatch(/<button[^>]*disabled=""[^>]*>(?:(?!<\/button>).)*TRANSMIT/s);
    expect(html({ onTransmitRequest: undefined })).not.toContain("TRANSMIT");
  });

  it("renders LISTEN, RESUME LISTENING, STOP LISTENING and the error with RETRY as text", () => {
    expect(html()).toContain("LISTEN");
    expect(html({ listen: { view: listenControlView("off", true, null), onListen: () => undefined, onStop: () => undefined } })).toContain("RESUME LISTENING");
    const listening = html({ radio: radioLamp("listening", true), listen: { view: listenControlView("listening", true, null), onListen: () => undefined, onStop: () => undefined } });
    expect(listening).toContain("STOP LISTENING");
    expect(listening).toContain("RADIO BUSY");
    const denied = html({
      radio: radioLamp("denied"),
      listen: { view: listenControlView("denied", false, { message: MIC_DENIED_MESSAGE, retryLabel: MIC_RETRY_LABEL }), onListen: () => undefined, onStop: () => undefined },
    });
    // The header keeps only the short state. The full message and RETRY are in the strip under the header.
    expect(denied).toContain("RADIO BLOCKED");
    expect(denied).not.toContain(MIC_DENIED_MESSAGE);
    expect(denied).not.toContain(">RETRY<");
    expect(denied).not.toContain('role="alert"');
  });

  it("omits the LISTEN control when the console has no radio handlers", () => {
    expect(html({ listen: undefined })).not.toContain("LISTEN<");
  });
});
