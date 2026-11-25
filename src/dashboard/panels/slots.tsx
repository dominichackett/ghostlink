"use client";

import { useMemo } from "react";
import type { CounterSlotProps, PanelSlotProps } from "../console/slots";
import { CountersBar } from "./CountersBar";
import { FleetPanel } from "./FleetPanel";
import { InventoryPanel } from "./InventoryPanel";
import { MapPanel } from "./MapPanel";
import { buildFleetRows } from "./fleet-model";
import { buildInventoryRows } from "./inventory-model";

/** `fleet` slot of the console shell. Registered by `register.ts`. */
export function FleetSlot({ snapshot, status, offline, lastUpdateMs, nowMs }: PanelSlotProps) {
  // The age column counts whole minutes, so the rows change only when the data or the minute changes.
  const minute = Math.floor(nowMs / 60_000);
  const { trucks, tonnageToday, tickets } = snapshot;
  const rows = useMemo(
    () => buildFleetRows({ trucks, tonnageToday, tickets }, minute * 60_000),
    [trucks, tonnageToday, tickets, minute],
  );
  return <FleetPanel rows={rows} status={status} offline={offline} lastUpdateMs={lastUpdateMs} />;
}

/** `counters` slot: the footer counters bar. */
export function CountersSlot({ snapshot }: CounterSlotProps) {
  return <CountersBar counts={snapshot.counts} />;
}

/** `inventory` slot: per-plant levels (Req 8.4). */
export function InventorySlot({ snapshot, status, offline, lastUpdateMs }: PanelSlotProps) {
  const rows = useMemo(() => buildInventoryRows(snapshot.inventory), [snapshot.inventory]);
  return <InventoryPanel rows={rows} status={status} offline={offline} lastUpdateMs={lastUpdateMs} />;
}

/** `map` slot of the console shell. */
export function MapSlot({ snapshot, status, offline, lastUpdateMs }: PanelSlotProps) {
  return <MapPanel snapshot={snapshot} status={status} offline={offline} lastUpdateMs={lastUpdateMs} />;
}
