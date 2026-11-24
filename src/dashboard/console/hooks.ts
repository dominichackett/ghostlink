// Browser hooks of the console shell. Each one wraps a store or a browser API that the shell reads.
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { resolveToken } from "../../design/tokens";
import { FleetState, type FleetSnapshot } from "../fleet-state";
import { SyncClient } from "../sync-client";
import {
  DEFAULT_DASH_THEME, readDashboardTheme, writeDashboardTheme, type DashboardTheme,
} from "../theme-store";
import { WIDE_MIN_WIDTH, STACK_BELOW_WIDTH, type LayoutProfile } from "./layout";

const SERVER_SNAPSHOT: FleetSnapshot = new FleetState().getSnapshot();

/** Starts the Sync client on mount and stops it on unmount. Panels read the snapshot (Req 7.1, 46.11). */
export function useSyncState(external?: SyncClient): { client: SyncClient; snapshot: FleetSnapshot } {
  const [client] = useState(() => external ?? new SyncClient());
  useEffect(() => {
    client.start();
    return () => client.stop();
  }, [client]);
  const snapshot = useSyncExternalStore(client.subscribe, client.getSnapshot, () => SERVER_SNAPSHOT);
  return { client, snapshot };
}

const WIDE_QUERY = `(min-width: ${WIDE_MIN_WIDTH}px)`;
const STACK_QUERY = `(width < ${STACK_BELOW_WIDTH}px)`;

function subscribeProfile(onChange: () => void): () => void {
  const queries = [matchMedia(WIDE_QUERY), matchMedia(STACK_QUERY)];
  for (const q of queries) q.addEventListener("change", onChange);
  return () => {
    for (const q of queries) q.removeEventListener("change", onChange);
  };
}

function profileSnapshot(): LayoutProfile {
  if (matchMedia(STACK_QUERY).matches) return "stacked";
  return matchMedia(WIDE_QUERY).matches ? "wide" : "compact";
}

/** The layout profile of the viewport. The server render and the first client render use `wide`. */
export function useLayoutProfile(): LayoutProfile {
  return useSyncExternalStore(subscribeProfile, profileSnapshot, () => "wide");
}

/** Current time in UTC ms, refreshed every second. */
export function useNow(intervalMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}

/**
 * Dashboard theme, persisted per browser through `theme-store.ts` (Req 46.3). The inline head script has set
 * `data-theme` before first paint, so this hook only reads the stored value after mount and applies changes.
 */
export function useDashboardTheme(): [DashboardTheme, (theme: DashboardTheme) => void] {
  const [theme, setTheme] = useState<DashboardTheme>(DEFAULT_DASH_THEME);
  useEffect(() => {
    setTheme(readDashboardTheme());
  }, []);
  const change = useCallback((next: DashboardTheme) => {
    setTheme(next);
    writeDashboardTheme(next, undefined, document.documentElement);
    const color = resolveToken(next, "bg");
    if (color) document.querySelector('meta[name="theme-color"]')?.setAttribute("content", color);
  }, []);
  return [theme, change];
}
