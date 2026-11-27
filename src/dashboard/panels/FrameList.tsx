"use client";

import { useMemo } from "react";
import type { UiConfig } from "../../../config/config-schema";
import { formatLocalTime } from "../../copy/format";
import { frameLabels, statusLabelDisplay } from "../../copy/terms";
import { DataTable, type DataTableColumn } from "../../ui/DataTable";
import { StatusBadge } from "../../ui/StatusBadge";
import type { FrameRow } from "./frame-model";

export interface FrameListProps {
  /** Rows newest first, from `buildFrameRows`. */
  rows: readonly FrameRow[];
  /** Status labels of the active configuration (Req 13.7, 13.15). */
  ui: Pick<UiConfig, "statusLabels">;
}

function statusText(ui: Pick<UiConfig, "statusLabels">, r: FrameRow): string {
  switch (r.kind.kind) {
    case "load": return statusLabelDisplay(r.kind.status, ui);
    case "ack": return frameLabels.ack;
    case "beacon": return frameLabels.beacon;
    default: return r.kind.code === null ? "" : `0x${r.kind.code.toString(16).toUpperCase()}`;
  }
}

function columnsFor(ui: Pick<UiConfig, "statusLabels">): readonly DataTableColumn<FrameRow>[] {
  const text = (r: FrameRow) => statusText(ui, r);
  return [
  { id: "time", header: frameLabels.time, kind: "time", value: (r) => r.frameMs, render: (r) => formatLocalTime(r.frameMs), weight: 1 },
  { id: "callSign", header: frameLabels.callSign, kind: "code", value: (r) => r.callSign, weight: 1 },
  { id: "source", header: frameLabels.source, kind: "code", value: (r) => r.source, weight: 1.3 },
  { id: "destination", header: frameLabels.destination, kind: "code", value: (r) => r.destination, weight: 1.6 },
  {
    id: "status", header: frameLabels.status, kind: "code", value: text, weight: 2.2,
    render: (r) => (r.kind.kind === "load" ? <StatusBadge status={r.kind.status} label={text(r)} /> : text(r)),
  },
  { id: "coordinates", header: frameLabels.coordinates, kind: "code", value: (r) => r.coordinates, weight: 1.7 },
  { id: "received", header: frameLabels.received, kind: "time", value: (r) => r.receivedMs, render: (r) => (r.receivedMs === null ? "" : formatLocalTime(r.receivedMs)), weight: 1 },
  { id: "channel", header: frameLabels.channel, kind: "code", value: (r) => r.channel, weight: 1 },
  ];
}

/**
 * Received frames, newest first, with call sign, source, destination, load status, coordinates, time received and the
 * Channel of first receipt (Req 6.1, 6.8). The table is virtualised.
 */
export function FrameList({ rows, ui }: FrameListProps) {
  const columns = useMemo(() => columnsFor(ui), [ui]);
  return <DataTable label={frameLabels.table} columns={columns} rows={rows} getRowId={(r) => r.frameId} />;
}
