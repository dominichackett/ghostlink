// Real browser bindings for `DriverControllerDeps`. Client-only: call it from an effect, never during server rendering.
// Relative URLs only: the GhostLink server is the only host the Driver App contacts.

import { ModemHost, type ModemHostOptions } from "../../modem/modem-host";
import { IndexedDbStorage } from "../outbox";
import type { EventSourceLike } from "../ticket-receiver";
import type { DriverControllerDeps } from "./driver-controller";

export function createBrowserDriverDeps(modemOptions: ModemHostOptions): DriverControllerDeps {
  return {
    storage: localStorage,
    openOutboxStorage: () => IndexedDbStorage.open(indexedDB),
    modem: new ModemHost(modemOptions),
    geolocation: typeof navigator !== "undefined" && navigator.geolocation ? navigator.geolocation : null,
    wakeLock:
      typeof navigator !== "undefined" && "wakeLock" in navigator
        ? (navigator as Navigator & { wakeLock: NonNullable<DriverControllerDeps["wakeLock"]> }).wakeLock
        : null,
    fetch: (url, init) => fetch(url, init as RequestInit),
    createEventSource: (url) => new EventSource(url) as unknown as EventSourceLike,
    online: {
      isOnline: () => navigator.onLine,
      subscribe: (listener) => {
        const on = () => listener(true);
        const off = () => listener(false);
        window.addEventListener("online", on);
        window.addEventListener("offline", off);
        return () => {
          window.removeEventListener("online", on);
          window.removeEventListener("offline", off);
        };
      },
    },
    visibility: {
      isVisible: () => document.visibilityState === "visible",
      subscribe: (listener) => {
        const h = () => listener(document.visibilityState === "visible");
        document.addEventListener("visibilitychange", h);
        return () => document.removeEventListener("visibilitychange", h);
      },
    },
    timers: {
      setTimeout: (fn, ms) => setTimeout(fn, ms),
      clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
    },
    now: () => Date.now(),
    random: () => Math.random(),
  };
}
