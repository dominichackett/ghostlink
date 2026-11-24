"use client";
// Status dock of the Directions Screen and the ticket view (task 18.3; Req 15.3, 15.12, 33.21, 45.1, 45.2, 45.10).
// Four 64 px slots in a 2 x 2 grid, so statuses stay one tap away while the screen is open. A dump truck shows all four
// of its buttons. A ready-mix truck shows the next three statuses after the current one (`dockButtons`) and a fixed
// fourth slot, ALL STATUSES, that opens a sheet with the full set. A tap goes through the same handler as the Main
// screen, from the dock and from the sheet: the frame is sent and the telemetry and the Beacon Scheduler keep running
// because they do not depend on this screen. The screen's ghost-tap guard wraps both.
import { useRef, useState } from "react";
import { driverLabels } from "../../copy/terms";
import { Button } from "../../ui/Button";
import { Icon } from "../../ui/icons/Icon";
import { StatusButton } from "../../ui/StatusButton";
import { dockButtons } from "../ticket-screens";
import { AllStatusesSheet } from "./AllStatusesSheet";
import type { DriverController, DriverViewModel } from "./driver-controller";
import styles from "./StatusDock.module.css";
export interface StatusDockProps {
  controller: DriverController;
  view: DriverViewModel;
  onTapStatus?: (code: number) => void;
  /** Message of the last status that could not be sent or opened. */
  notice?: string | null;
  className?: string;
}
export function StatusDock({ controller, view, onTapStatus, notice = null, className }: StatusDockProps) {
  const [sheetOpen, setSheetOpen] = useState(false);
  const allRef = useRef<HTMLButtonElement | null>(null);
  // The click that follows a tap in the sheet lands on the dock once the sheet is gone. A pointer click on ALL STATUSES
  // counts only after a pointerdown on it, as in `useGhostTapGuard`, so that click does not reopen the sheet.
  const pointerDownOnAll = useRef(false);
  if (!view.callSignProvisioned || view.buttons.length === 0) return null;
  const items = dockButtons(view.buttons, view.currentStatus?.code);
  const message = notice ?? view.confirmation?.text ?? "";
  return (
    <section className={[styles.dock, className].filter(Boolean).join(" ")} data-part="status-dock" aria-label="Status buttons">
      <p className={styles.feedback} role={notice ? "alert" : "status"} data-tone={notice ? "bad" : "info"}>
        {message}
      </p>
      <div className={styles.grid} data-buttons={items.length}>
        {items.map((item) => {
          if (item.kind === "all") {
            return (
              <div key="all" className={styles.cell}>
                <Button
                  className={styles.all}
                  data-part="all-statuses"
                  onPointerDown={() => {
                    pointerDownOnAll.current = true;
                  }}
                  onClick={(e) => {
                    allRef.current = e.currentTarget;
                    const ghost = e.detail > 0 && !pointerDownOnAll.current;
                    pointerDownOnAll.current = false;
                    if (!ghost) setSheetOpen(true);
                  }}
                >
                  <Icon id="menu" size="md" />
                  <span>{driverLabels.allStatuses}</span>
                </Button>
              </div>
            );
          }
          const b = item.button;
          const state = view.buttonsDisabled ? "disabled" : view.pressedKey === b.key ? "pressed" : "idle";
          return (
            <div
              key={b.key}
              className={styles.cell}
              onPointerDown={() => controller.pointerDown(b.key)}
              onPointerUp={() => controller.pointerEnd()}
              onPointerCancel={() => controller.pointerEnd()}
            >
              <StatusButton
                className={styles.status}
                status={b.key}
                label={b.label}
                state={state}
                onActivate={() => onTapStatus?.(b.code)}
              />
            </div>
          );
        })}
      </div>
      <AllStatusesSheet
        controller={controller}
        view={view}
        open={sheetOpen}
        onOpenChange={setSheetOpen}
        onTapStatus={onTapStatus}
        returnFocusTo={allRef}
      />
    </section>
  );
}
