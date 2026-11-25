"use client";

import { useState } from "react";
import { dashboardLabels } from "../../copy/terms";
import { Icon } from "../../ui/icons/Icon";
import { Toggle } from "../../ui/primitives/Toggle";
import type { TxStationState } from "./header-status";
import styles from "./ConsoleHeader.module.css";

export interface TransmitStationToggleProps {
  /** Role of this browser from the `station` messages: `none`, `this-browser` or `other-browser` (Req 32.8, 32.10). */
  role: TxStationState;
  /** False while there is no sync session to claim the station with. */
  available: boolean;
  /** Claims (`true`) or releases (`false`) the station. Resolves false when the server refused or was unreachable. */
  onRequest: (enabled: boolean) => Promise<boolean>;
}

/**
 * Makes this browser the single Transmit Station, or releases it. Pressed means this browser is the station. Selecting
 * it while another browser holds the station takes the role over (Req 32.8). The state text itself is the header lamp.
 */
export function TransmitStationToggle({ role, available, onRequest }: TransmitStationToggleProps) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const change = (next: boolean) => {
    setBusy(true);
    setFailed(false);
    void onRequest(next).then((ok) => {
      setFailed(!ok);
      setBusy(false);
    });
  };
  return (
    <>
      <Toggle pressed={role === "this-browser"} onPressedChange={change} disabled={!available || busy}>
        <Icon id="send" size="sm" />
        <span>{dashboardLabels.transmitToggle}</span>
      </Toggle>
      {failed ? (
        <span className={styles.notice} role="alert" title={dashboardLabels.transmitRequestFailed}>
          {dashboardLabels.transmitRequestFailed}
        </span>
      ) : null}
    </>
  );
}
