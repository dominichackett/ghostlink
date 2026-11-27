"use client";

import { useMemo } from "react";
import { PanelState } from "../../ui/PanelState";
import type { PanelSlotProps } from "../console/slots";
import { ChannelDisplay } from "./ChannelDisplay";
import { useChannelStatus } from "./channel-status";
import { usePanelConfig } from "../config/ConfigProvider";
import { FrameList } from "./FrameList";
import { buildFrameRows, channelSummary } from "./frame-model";
import { tabViewFor } from "./panel-view";
import styles from "./FramesTab.module.css";

/**
 * `FRAMES` tab of the logs panel: the channel display above the frame list. The shell owns the logs `Panel`, so this
 * component renders the `empty`, `loading`, `error` and `offline` states itself (Req 46.9, 46.10, 46.11).
 */
export function FramesTab({ snapshot, status, offline, lastUpdateMs }: PanelSlotProps) {
  const rows = useMemo(() => buildFrameRows(snapshot.frames), [snapshot.frames]);
  const channels = useMemo(() => channelSummary(rows), [rows]);
  const radio = useChannelStatus();
  // The status labels come from the configuration, so the tab waits for it (Req 13.13, 13.14).
  const { config, status: panelStatus, stateAction } = usePanelConfig(status);
  const view = tabViewFor(panelStatus, offline, rows.length > 0);
  if (view.state || !config) {
    const state = view.state ?? "loading";
    return <PanelState panel="logs" tab="FRAMES" state={state} lastUpdateMs={lastUpdateMs} action={state === "error" ? stateAction : undefined} />;
  }
  return (
    <div className={styles.root}>
      {view.offlineLine ? <PanelState panel="logs" tab="FRAMES" state="offline" lastUpdateMs={lastUpdateMs} /> : null}
      <ChannelDisplay rows={channels} txStation={radio.txStation} radio={radio.radio} radioBusy={radio.radioBusy} />
      <div className={styles.list}>
        <FrameList rows={rows} ui={config.ui} />
      </div>
    </div>
  );
}
