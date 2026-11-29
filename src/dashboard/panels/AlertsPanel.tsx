"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { acknowledgeFailedMessage } from "../../copy/alert-text";
import { AlertArea } from "../../ui/alerts/AlertArea";
import { alertTypeLabel } from "../../ui/alerts/severity";
import type { PanelSlotProps } from "../console/slots";
import { defaultDashboardApi, type DashboardApi, type VolumeApi } from "./api";
import { currentVolumeCorrectionOpener, registerVolumeCorrectionOpener, resolveOpen, type VolumeCorrectionTarget } from "./open-actions";
import { TonnageCorrectionDialog } from "./TonnageCorrectionDialog";
import type { CorrectionTarget } from "./tonnage-correction";
import { useConfig } from "../config/ConfigProvider";
import { buildTonnageRows, NO_TONNAGE_CONFIG } from "./tonnage-model";
import { VolumeCorrectionDialog } from "./VolumeCorrectionDialog";

export interface AlertsPanelProps extends PanelSlotProps {
  /** REST calls. Tests pass a fake. */
  api?: DashboardApi;
  /** Volume correction route. Tests pass a fake. */
  volumeApi?: VolumeApi;
}

interface AlertNotice {
  alertId: string;
  kind: "error" | "info";
  text: string;
}

/**
 * The persistent Alert Area on the main screen (Req 8.4, 8.5, 11.6, 30.18, 31.13, 36.7, 46.5, 46.6, 46.7). It lists the
 * alerts of the `AlertStore` of the fleet state, each until it is resolved or acknowledged. `ACK` posts to the server for
 * a server alert and then moves the alert to the ACKNOWLEDGED section. `OPEN` opens the haul volume correction dialog or the
 * volume correction dialog (see `open-actions.ts`).
 */
export function AlertsPanel({ client, snapshot, status, offline, lastUpdateMs, nowMs, api: apiProp, volumeApi }: AlertsPanelProps) {
  const api = useMemo(() => apiProp ?? defaultDashboardApi(), [apiProp]);
  const store = client.alerts;
  const held = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  const alerts = useMemo(() => [...held.active, ...held.acknowledged], [held]);
  // The alert list does not wait for the configuration. Site names and bounds are unknown until it is loaded.
  const config = useConfig() ?? NO_TONNAGE_CONFIG;
  const tonnage = useMemo(() => buildTonnageRows(config, snapshot.tonnageToday), [config, snapshot.tonnageToday]);
  const [notice, setNotice] = useState<AlertNotice | null>(null);
  const [target, setTarget] = useState<CorrectionTarget | null>(null);
  const [volumeTarget, setVolumeTarget] = useState<VolumeCorrectionTarget | null>(null);
  const returnFocus = useRef<HTMLElement | null>(null);

  // The dialog is the volume correction control of `open-actions.ts` while this panel is mounted (Req 36.7, 38.1).
  useEffect(() => registerVolumeCorrectionOpener((t) => {
    returnFocus.current = document.activeElement as HTMLElement | null;
    setVolumeTarget(t);
  }), []);

  const acknowledge = useCallback(async (id: string) => {
    const alert = store.get(id);
    if (!alert || alert.status !== "ACTIVE") return;
    setNotice(null);
    const serverId = alert.ref?.serverId;
    if (serverId === undefined) {
      store.acknowledge(id, Date.now()); // raised in the browser, so there is no server record to update
      return;
    }
    const res = await api.acknowledgeAlert(serverId);
    if (res.ok) store.acknowledge(id, Date.now());
    else setNotice({ alertId: id, kind: "error", text: acknowledgeFailedMessage(`${alertTypeLabel(alert.type)} ${alert.subject}`, res.message) });
  }, [api, store]);

  const open = useCallback((id: string) => {
    const alert = store.get(id);
    if (!alert) return;
    setNotice(null);
    const result = resolveOpen(config, alert, tonnage);
    if (!result) return;
    switch (result.kind) {
      case "tonnage":
        returnFocus.current = document.activeElement as HTMLElement | null;
        setTarget(result.target);
        break;
      case "volume":
        currentVolumeCorrectionOpener()?.(result.target);
        break;
      case "notice":
        setNotice({ alertId: id, kind: "info", text: result.text });
    }
  }, [store, config, tonnage]);

  // A line about an alert goes when the alert is resolved or acknowledged, so it never outlives the alert (Req 46.7).
  const shown = notice && store.get(notice.alertId)?.status === "ACTIVE" ? notice : null;

  return (
    <>
      <AlertArea
        alerts={alerts}
        nowMs={nowMs}
        status={status}
        offline={offline}
        lastUpdateMs={lastUpdateMs}
        onAcknowledge={acknowledge}
        onOpen={open}
        notice={shown}
        wrapDetail
      />
      <TonnageCorrectionDialog
        target={target}
        api={api}
        onApplied={() => setTarget(null)}
        onClose={() => setTarget(null)}
        returnFocusTo={returnFocus}
      />
      <VolumeCorrectionDialog
        target={volumeTarget}
        tickets={snapshot.tickets}
        pours={snapshot.pours}
        api={volumeApi}
        onApplied={() => setVolumeTarget(null)}
        onClose={() => setVolumeTarget(null)}
        returnFocusTo={returnFocus}
      />
    </>
  );
}
