"use client";

import { formatCount, formatLocalTime } from "../../copy/format";
import { channelLabels } from "../../copy/terms";
import { DataTable, type DataTableColumn } from "../../ui/DataTable";
import { Num } from "../../ui/Num";
import { StatusLamp, type LampTone } from "../../ui/StatusLamp";
import type { TxStationState } from "../console/header-status";
import { radioBusyState, type RadioBusyState } from "./channel-status";
import type { ChannelRow } from "./frame-model";
import styles from "./ChannelDisplay.module.css";

export interface ChannelDisplayProps {
  rows: readonly ChannelRow[];
  txStation: TxStationState;
  radio: Parameters<typeof radioBusyState>[0]["radio"];
  radioBusy: boolean;
}

const TX_TEXT: Record<TxStationState, { label: string; tone: LampTone }> = {
  none: { label: channelLabels.txNone, tone: "warn" },
  "this-browser": { label: channelLabels.txThisBrowser, tone: "ok" },
  "other-browser": { label: channelLabels.txOtherBrowser, tone: "info" },
};

const RADIO_TEXT: Record<RadioBusyState, { label: string; tone: LampTone }> = {
  busy: { label: channelLabels.radioBusy, tone: "warn" },
  clear: { label: channelLabels.radioClear, tone: "ok" },
  off: { label: channelLabels.radioOff, tone: "off" },
};

const COLUMNS: readonly DataTableColumn<ChannelRow>[] = [
  { id: "channel", header: channelLabels.channel, kind: "code", value: (r) => r.channel, weight: 1.4 },
  // The header names the unit (frames), so the cell shows the count alone to fit the 304 px compact column.
  { id: "frames", header: channelLabels.frames, kind: "number", value: (r) => r.frames, weight: 1, render: (r) => <Num value={formatCount(r.frames)} /> },
  { id: "lastCallSign", header: channelLabels.lastCallSign, kind: "code", value: (r) => r.lastCallSign, weight: 1.2 },
  { id: "lastAt", header: channelLabels.lastAt, kind: "time", value: (r) => r.lastMs, weight: 1.4, render: (r) => (r.lastMs === null ? "" : formatLocalTime(r.lastMs)) },
];

/**
 * Channel of first arrival per frame (one row per Channel, counted over the listed frames), the Transmit Station state
 * and the busy state of the dispatch radio (Req 6.1, 6.8, 32.10). It sits at the top of the `FRAMES` tab of the logs
 * panel: the header already carries the two states as lamps, and the frame list is where the Channel of each frame is
 * read, so the display stays next to it.
 */
export function ChannelDisplay({ rows, txStation, radio, radioBusy }: ChannelDisplayProps) {
  const tx = TX_TEXT[txStation];
  const rd = RADIO_TEXT[radioBusyState({ radio, radioBusy })];
  return (
    <section className={styles.root} aria-label={channelLabels.table}>
      <div className={styles.table}>
        <DataTable label={channelLabels.table} columns={COLUMNS} rows={rows} getRowId={(r) => r.channel} initialVisibleRows={2} />
      </div>
      <div className={styles.states}>
        <span className={styles.state}>
          <span className={styles.name}>{channelLabels.txStation}</span>
          <StatusLamp tone={tx.tone} label={tx.label} />
        </span>
        <span className={styles.state}>
          <span className={styles.name}>{channelLabels.radio}</span>
          <StatusLamp tone={rd.tone} label={rd.label} />
        </span>
      </div>
    </section>
  );
}
