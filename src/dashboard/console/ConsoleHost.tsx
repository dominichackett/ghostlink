"use client";
// Client host of the dispatch console. It owns the Sync client, the dashboard radio receiver and the Transmit Station
// module, and passes their real state to `Console` (Req 6.9, 32.6, 32.10). The receiver is created here but not
// started: the browser asks for the microphone only after a user gesture, so the LISTEN control of the header calls
// `listen()` from its click handler and the choice is remembered per browser, never auto-started.
import { useEffect, useState, useSyncExternalStore } from "react";
import { ModemHost } from "../../modem/modem-host";
import { DEFAULT_QUIET_PERIOD_MS } from "../../modem/channel-activity";
import { DECODER_MODULE_URL, ENCODER_MODULE_URL } from "../../driver/ui/worklet-urls";
import { RadioReceiver } from "../radio-receiver";
import { SyncClient } from "../sync-client";
import {
  DEFAULT_MAX_BACKOFF_MS, TransmitStation, type CourtesySettings,
} from "../transmit-station";
import { ConfigProvider } from "../config/ConfigProvider";
import { announcedConfigVersion, ConfigStore } from "../config/config-store";
import { Console, type ConsoleProps } from "./Console";
import { RadioListenController } from "./header-controls";

/** Modem host of the dashboard: one `AudioContext` for the decoder (receiver) and the encoder (Transmit Station). */
export function createDashboardModem(): ModemHost {
  return new ModemHost({ encoderModuleUrl: ENCODER_MODULE_URL, decoderModuleUrl: DECODER_MODULE_URL });
}

/** Receiver wired to the modem host, the page's `fetch` and the Sync client's WebSocket. */
export function createDashboardReceiver(client: SyncClient, modem: ModemHost = createDashboardModem()): RadioReceiver {
  return new RadioReceiver({
    modem,
    fetch: (url, init) => fetch(url, init as unknown as RequestInit),
    report: (message) => client.send(message),
  });
}

/** Courtesy settings from `GET /api/config` (same origin), or the defaults when it cannot be read (Req 13.23, 13.24). */
async function loadCourtesySettings(): Promise<CourtesySettings> {
  const fallback: CourtesySettings = { quietPeriodMs: DEFAULT_QUIET_PERIOD_MS, maxBackoffMs: DEFAULT_MAX_BACKOFF_MS };
  try {
    const res = await fetch("/api/config");
    if (!res.ok) return fallback;
    const cfg = (await res.json()) as { beacon?: { cadQuietPeriodMs?: unknown }; tickets?: { maxDownlinkBackoffMs?: unknown } };
    const num = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : d);
    return {
      quietPeriodMs: num(cfg.beacon?.cadQuietPeriodMs, fallback.quietPeriodMs),
      maxBackoffMs: num(cfg.tickets?.maxDownlinkBackoffMs, fallback.maxBackoffMs),
    };
  } catch {
    return fallback;
  }
}

function createRuntime() {
  const modem = createDashboardModem();
  let station: TransmitStation | undefined;
  const config = new ConfigStore();
  const client = new SyncClient({
    onMessage: (message) => {
      station?.onServerMessage(message);
      // A `config` message or the snapshot's `configVersion` that is newer than the held version loads the config (Req 13.5).
      const version = announcedConfigVersion(message as { type?: unknown });
      if (version !== null) config.applyVersion(version);
    },
  });
  const receiver = createDashboardReceiver(client, modem);
  const listen = new RadioListenController(receiver);
  station = new TransmitStation({
    clock: { now: () => Date.now(), setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>) },
    random: Math.random,
    audio: { init: () => modem.initTx(), tx: (bytes) => modem.tx(bytes), abort: () => modem.abort() },
    // The decoder reports `busy` while it hears the channel or a frame (Req 32.10).
    busy: { isBusy: () => receiver.getSnapshot().busy, subscribe: receiver.subscribe },
    audioGranted: () => receiver.getSnapshot().state === "listening",
    settings: loadCourtesySettings,
    send: (message) => client.send(message),
  });
  return { client, receiver, listen, station, config };
}

export function ConsoleHost(props: Omit<ConsoleProps, "client" | "radio" | "radioBusy" | "radioError" | "radioRemembered" | "onRadioListen" | "onRadioStop">) {
  const [{ client, receiver, listen, station, config }] = useState(createRuntime);
  const radio = useSyncExternalStore(receiver.subscribe, receiver.getSnapshot, receiver.getSnapshot);
  // Storage is not readable on the server, so the first render says "not remembered" and the client snapshot follows.
  const remembered = useSyncExternalStore(listen.subscribe, listen.getSnapshot, () => false);
  // The Transmit Station tells the server when the audio input permission changes (Req 32.9).
  useEffect(() => receiver.subscribe(() => station.refreshAudio()), [receiver, station]);
  // The Config Client loads at mount, retries every 5 s on failure and stops with the page (Req 13.5, 13.6).
  useEffect(() => {
    void config.load();
    return () => config.stop();
  }, [config]);
  return (
    <ConfigProvider store={config} autoLoad={false}>
      <Console
        {...props}
        client={client}
        radio={radio.state}
        radioBusy={radio.busy}
        radioError={radio.error}
        radioRemembered={remembered}
        onRadioListen={() => void listen.listen()}
        onRadioStop={() => listen.stop()}
      />
    </ConfigProvider>
  );
}
