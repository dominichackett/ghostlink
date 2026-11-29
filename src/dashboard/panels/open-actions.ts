// What the `OPEN` button of an alert does (Req 30.18, 36.7). Plain TypeScript with no browser dependency.
//
// A Haul Review Alert opens the haul volume correction dialog of its entry. A Volume Review Alert opens the volume
// correction dialog of task 20.7. The `AlertsPanel` registers the dialog here with `registerVolumeCorrectionOpener` while
// it is mounted, so the Alert Area does not import the dialog. A pour that names no ticket cannot be corrected, so `OPEN`
// shows a line in the Alert Area that says so and the alert stays active.
import { haulEntryMissingMessage, volumeCorrectionNoTicketMessage } from "../../copy/alert-text";
import type { AlertItem } from "../../ui/alerts/severity";
import { boundsOf, type TonnageConfig, type TonnageRow } from "./tonnage-model";
import type { CorrectionTarget } from "./tonnage-correction";

export interface VolumeCorrectionTarget {
  /** Alert Area id of the alert that was opened. */
  alertId: string;
  /** Ticket of the pour, or null when the pour frame named no ticket. */
  ticketId: number | null;
  callSign: string | null;
}

export type VolumeCorrectionOpener = (target: VolumeCorrectionTarget) => void;

let volumeOpener: VolumeCorrectionOpener | null = null;

/** Registers the volume correction dialog (task 20.7). Returns a function that removes it. */
export function registerVolumeCorrectionOpener(opener: VolumeCorrectionOpener): () => void {
  volumeOpener = opener;
  return () => {
    if (volumeOpener === opener) volumeOpener = null;
  };
}

export function currentVolumeCorrectionOpener(): VolumeCorrectionOpener | null {
  return volumeOpener;
}

export type OpenResult =
  | { kind: "tonnage"; target: CorrectionTarget }
  | { kind: "volume"; target: VolumeCorrectionTarget }
  | { kind: "notice"; text: string };

/**
 * Decides what `OPEN` does for `alert`. `tonnage` is the haul volume list of the operational day, which holds the current
 * haul volume of the entry for the dialog.
 */
export function resolveOpen(config: TonnageConfig, alert: AlertItem, tonnage: readonly TonnageRow[]): OpenResult | null {
  const ref = alert.ref ?? {};
  if (alert.type === "TONNAGE_REVIEW") {
    const callSign = ref.callSign ?? alert.subject;
    if (ref.tonnageLogId == null) return { kind: "notice", text: haulEntryMissingMessage(callSign) };
    const row = tonnage.find((r) => r.id === ref.tonnageLogId);
    return {
      kind: "tonnage",
      target: row
        ? { id: row.id, callSign: row.callSign, currentTenths: row.tenths, bounds: boundsOf(config, row.callSign) }
        : { id: ref.tonnageLogId, callSign, currentTenths: null, bounds: boundsOf(config, callSign) },
    };
  }
  if (alert.type === "VOLUME_REVIEW") {
    const ticketId = ref.ticketId ?? null;
    if (ticketId === null) return { kind: "notice", text: volumeCorrectionNoTicketMessage(alert.ref?.callSign ?? alert.subject ?? null) };
    return { kind: "volume", target: { alertId: alert.id, ticketId, callSign: ref.callSign ?? alert.subject ?? null } };
  }
  return null;
}
