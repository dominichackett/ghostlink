"use client";

import { useMemo } from "react";
import type { CounterSlotProps, PanelSlotProps } from "../console/slots";
import { CountersBar } from "./CountersBar";
import { Panel } from "../../ui/Panel";
import { FleetPanel } from "./FleetPanel";
import { InventoryPanel } from "./InventoryPanel";
import { MapPanel } from "./MapPanel";
import { usePanelConfig } from "../config/ConfigProvider";
import { operationalDayOffset } from "../fleet-state";
import { buildFleetRows } from "./fleet-model";
import { buildInventoryRows } from "./inventory-model";
import { buildVolumeView, EMPTY_VOLUME_VIEW } from "./volume-model";
import { VolumeSummaryPanel } from "./VolumeSummaryPanel";

/** `fleet` slot of the console shell. Registered by `register.ts`. */
export function FleetSlot({ snapshot, status, offline, lastUpdateMs, nowMs }: PanelSlotProps) {
  const { config, status: panelStatus, stateAction } = usePanelConfig(status);
  // The age column counts whole minutes, so the rows change only when the data or the minute changes.
  const minute = Math.floor(nowMs / 60_000);
  const { trucks, tonnageToday, tickets } = snapshot;
  const rows = useMemo(
    () => buildFleetRows({ trucks, tonnageToday, tickets }, minute * 60_000),
    [trucks, tonnageToday, tickets, minute],
  );
  // The status labels come from the configuration, so the panel waits for it (Req 13.13, 13.14).
  if (!config) return <Panel panel="fleet" status={panelStatus} offline={offline} lastUpdateMs={lastUpdateMs} stateAction={stateAction} />;
  return <FleetPanel rows={rows} ui={config.ui} status={panelStatus} stateAction={stateAction} offline={offline} lastUpdateMs={lastUpdateMs} />;
}

/** `counters` slot: the footer counters bar. */
export function CountersSlot({ snapshot }: CounterSlotProps) {
  return <CountersBar counts={snapshot.counts} />;
}

/** `inventory` slot: per-plant levels (Req 8.4). */
export function InventorySlot({ snapshot, status, offline, lastUpdateMs }: PanelSlotProps) {
  // Without a configuration the panel stays loading, or shows the error state with a retry action (Req 13.13, 13.14).
  const { config, status: panelStatus, stateAction } = usePanelConfig(status);
  const rows = useMemo(() => (config ? buildInventoryRows(config, snapshot.inventory) : []), [config, snapshot.inventory]);
  return <InventoryPanel rows={rows} status={panelStatus} stateAction={stateAction} offline={offline} lastUpdateMs={lastUpdateMs} />;
}

/**
 * `volumes` slot: the daily summaries. The sums come from the Pour Records and tickets of the client state through the
 * server's own aggregation, so a `pour` or `returned` message updates them in the same render (Req 39.5). The operational
 * day follows the clock by the minute.
 */
export function VolumesSlot({ snapshot, status, offline, lastUpdateMs, nowMs }: PanelSlotProps) {
  const minute = Math.floor(nowMs / 60_000);
  const { config, status: panelStatus, stateAction } = usePanelConfig(status);
  const { pours, tickets, operationalDayOffsetMinutes } = snapshot;
  const view = useMemo(
    () => (config
      ? buildVolumeView(config, { pours, tickets, offsetMinutes: operationalDayOffset({ operationalDayOffsetMinutes }, config) }, minute * 60_000)
      : EMPTY_VOLUME_VIEW),
    [config, pours, tickets, operationalDayOffsetMinutes, minute],
  );
  return <VolumeSummaryPanel view={view} status={panelStatus} stateAction={stateAction} offline={offline} lastUpdateMs={lastUpdateMs} />;
}

/** `map` slot of the console shell. */
export function MapSlot({ snapshot, status, offline, lastUpdateMs }: PanelSlotProps) {
  return <MapPanel snapshot={snapshot} status={status} offline={offline} lastUpdateMs={lastUpdateMs} />;
}
