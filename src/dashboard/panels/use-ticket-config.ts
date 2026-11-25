"use client";
// The ticket config as a React hook. One request per page load. A failed read is tried again the next time the form
// opens, because `reload` clears the cached failure.
import { useCallback, useEffect, useState } from "react";
import { loadTicketConfig, type TicketConfigLoad } from "./ticket-config";

let cached: TicketConfigLoad | null = null;
let inflight: Promise<TicketConfigLoad> | null = null;

function load(): Promise<TicketConfigLoad> {
  inflight ??= loadTicketConfig((url) => fetch(url)).then((r) => {
    cached = r;
    inflight = null;
    return r;
  });
  return inflight;
}

/** `{status:"loading"}` until the config is read, then `ready` or `error`. `reload` reads it again after an error. */
export function useTicketConfig(): { load: TicketConfigLoad; reload: () => void } {
  const [state, setState] = useState<TicketConfigLoad>(cached ?? { status: "loading" });
  useEffect(() => {
    let live = true;
    if (cached && cached.status === "ready") {
      setState(cached);
      return;
    }
    void load().then((r) => { if (live) setState(r); });
    return () => { live = false; };
  }, []);
  const reload = useCallback(() => {
    cached = null;
    setState({ status: "loading" });
    void load().then(setState);
  }, []);
  return { load: state, reload };
}
