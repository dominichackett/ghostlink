import { describe, expect, it } from "vitest";
import { browserAudioSupported, ModemHost, type ModemHostDeps } from "../../src/modem/modem-host";
import { RxController } from "../../src/driver/rx-controller";
// Plain-HTTP LAN origins have no AudioWorklet or getUserMedia. Audio is "unavailable", not an AUDIO_FAULT (Req 1.6).
function insecureDeps(): ModemHostDeps {
  const boom = () => {
    throw new TypeError("Cannot read properties of undefined (reading 'addModule')");
  };
  return { createContext: boom, createWorkletNode: boom, getUserMedia: () => Promise.reject(boom), audioSupported: () => false };
}
const options = { encoderModuleUrl: "/e.js", decoderModuleUrl: "/d.js" };
describe("modem host on an insecure origin", () => {
  it("initTx and startRx report UNAVAILABLE and never set the fault flag", async () => {
    const host = new ModemHost(options, insecureDeps());
    expect(await host.initTx()).toMatchObject({ ok: false, reason: "UNAVAILABLE" });
    expect(await host.startRx()).toMatchObject({ ok: false, reason: "UNAVAILABLE" });
    expect(host.faulted).toBe(false);
  });
  it("RxController maps UNAVAILABLE to the unavailable state", async () => {
    const host = new ModemHost(options, insecureDeps());
    const rx = new RxController({ modem: host, onFrame: () => undefined });
    expect(await rx.start()).toBe("unavailable");
    expect(rx.permissionDenied).toBe(false);
  });
  it("browserAudioSupported is false in Node, which has no AudioContext", () => {
    expect(browserAudioSupported()).toBe(false);
  });
});
