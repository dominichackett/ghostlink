"use client";

import { useCallback, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { acknowledgeFailedMessage } from "../../copy/alert-text";
import { AlertArea } from "../../ui/alerts/AlertArea";
import type { PanelSlotProps } from "../console/slots";
import { defaultDashboardApi, type DashboardApi } from "./api";
import { currentVolumeCorrectionOpener, resolveOpen } from "./open-actions";
import { TonnageCorrectionDialog } from "./TonnageCorrectionDialog";
import type { CorrectionTarget } from "./tonnage-correction";
import { buildTonnageRows } from "./tonnage-model";

export interface AlertsPanelProps extends PanelSlotProps {
  /** REST calls. Tests pass a fake. */
  api?: DashboardApi;
}

interface AlertNotice {
  alertId: string;
  kind: "error" | "info";
  text: string;
}

/**
 * The persistent Alert Area on the main screen (Req 8.4, 8.5, 11.6, 30.18, 31.13, 36.7, 46.5, 46.6, 46.7). It lists the
 * alerts of the `AlertStore` of the fleet state, each until it is resolved or acknowledged. `ACK` posts to the server for
 * a server alert and then moves the alert to the ACKNOWLEDGED section. `OPEN` opens the tonnage correction dialog or the
 * volume correction control (see `open-actions.ts`).
 */
export function AlertsPanel({ client, snapshot, status, offline, lastUpdateMs, nowMs, api: apiProp }: AlertsPanelProps) {
  const api = useMemo(() => apiProp ?? defaultDashboardApi(), [apiProp]);
  const store = client.alerts;
  const held = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  const alerts = useMemo(() => [...held.active, ...held.acknowledged], [held]);
  const tonnage = useMemo(() => buildTonnageRows(snapshot.tonnageToday), [snapshot.tonnageToday]);
  const [notice, setNotice] = useState<AlertNotice | null>(null);
  const [target, setTarget] = useState<CorrectionTarget | null>(null);
  const returnFocus = useRef<HTMLElement | null>(null);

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
    else setNotice({ alertId: id, kind: "error", text: acknowledgeFailedMessage(`${alert.type.replace(/_/g, " ")} ${alert.subject}`, res.message) });
  }, [api, store]);

  const open = useCallback((id: string) => {
    const alert = store.get(id);
    if (!alert) return;
    setNotice(null);
    const volume = currentVolumeCorrectionOpener();
    const result = resolveOpen(alert, tonnage, volume !== null);
    if (!result) return;
    switch (result.kind) {
      case "tonnage":
        returnFocus.current = document.activeElement as HTMLElement | null;
        setTarget(result.target);
        break;
      case "volume":
        volume?.(result.target);
        break;
      case "notice":
        setNotice({ alertId: id, kind: "info", text: result.text });
    }
  }, [store, tonnage]);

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
    </>
  );
}
