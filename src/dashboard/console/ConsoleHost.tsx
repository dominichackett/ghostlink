"use client";
// Client host of the dispatch console. It owns the Sync client and the dashboard radio receiver and passes their real
// state to `Console` (Req 6.9, 32.10). The receiver is created here but not started: the browser asks for the
// microphone only after a user gesture, so a control that calls `receiver.start()` and `retry()` belongs to the radio
// UI, not to page load.
import { useState, useSyncExternalStore } from "react";
import { ModemHost } from "../../modem/modem-host";
import { DECODER_MODULE_URL, ENCODER_MODULE_URL } from "../../driver/ui/worklet-urls";
import { RadioReceiver } from "../radio-receiver";
import { SyncClient } from "../sync-client";
import { Console, type ConsoleProps } from "./Console";

/** Receiver wired to the real modem host, the page's `fetch` and the Sync client's WebSocket. */
export function createDashboardReceiver(client: SyncClient): RadioReceiver {
  return new RadioReceiver({
    modem: new ModemHost({ encoderModuleUrl: ENCODER_MODULE_URL, decoderModuleUrl: DECODER_MODULE_URL }),
    fetch: (url, init) => fetch(url, init as unknown as RequestInit),
    report: (message) => client.send(message),
  });
}

export function ConsoleHost(props: Omit<ConsoleProps, "client" | "radio" | "radioBusy">) {
  const [client] = useState(() => new SyncClient());
  const [receiver] = useState(() => createDashboardReceiver(client));
  const radio = useSyncExternalStore(receiver.subscribe, receiver.getSnapshot, receiver.getSnapshot);
  return <Console {...props} client={client} radio={radio.state} radioBusy={radio.busy} />;
}
