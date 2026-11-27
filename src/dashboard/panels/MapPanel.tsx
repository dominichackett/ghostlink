"use client";
import { useCallback, useMemo, useState, useSyncExternalStore } from "react";
import { Panel, type PanelStatus } from "../../ui/Panel";
import { MapView } from "../../ui/map/MapView";
import type { MapTheme } from "../../design/map-style";
import type { FleetSnapshot } from "../fleet-state";
import { usePanelConfig } from "../config/ConfigProvider";
import { buildMapViews } from "./map-model";
import { panelStatusFor, type SlotStatus } from "./panel-view";

export interface MapPanelProps {
  snapshot: Pick<FleetSnapshot, "trucks" | "tickets">;
  status: SlotStatus;
  offline: boolean;
  lastUpdateMs: number | null;
}

/** Dashboard theme from `data-theme` on `<html>`, which the console and the head script keep current (Req 46.3). */
function subscribeTheme(onChange: () => void): () => void {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  return () => observer.disconnect();
}
const themeSnapshot = (): MapTheme => (document.documentElement.getAttribute("data-theme") === "dash-light" ? "dash-light" : "dash-dark");
export function useMapTheme(): MapTheme {
  return useSyncExternalStore(subscribeTheme, themeSnapshot, () => "dash-dark");
}

/**
 * Map panel: the offline basemap with a marker per truck, quarry, plant and open Customer Pour Site (Req 47.1-47.5).
 * It is empty until a truck has a position. The basemap fails into the panel's `error` state (Req 46.9, 46.10).
 */
export function MapPanel({ snapshot, status, offline, lastUpdateMs }: MapPanelProps) {
  const theme = useMapTheme();
  const [failed, setFailed] = useState(false);
  const { trucks: truckSource, tickets } = snapshot;
  const { config, status: configStatus, stateAction } = usePanelConfig(status);
  const views = useMemo(
    () => (config ? buildMapViews({ trucks: truckSource, tickets }, config) : { trucks: [], sites: [] }),
    [config, truckSource, tickets],
  );
  const onError = useCallback(() => setFailed(true), []);
  const panelStatus: PanelStatus = failed ? "error" : panelStatusFor(configStatus, views.trucks.length > 0);
  return (
    <Panel panel="map" status={panelStatus} offline={offline} lastUpdateMs={lastUpdateMs} stateAction={stateAction}>
      <MapView theme={theme} trucks={views.trucks} sites={views.sites} onError={onError} />
    </Panel>
  );
}
