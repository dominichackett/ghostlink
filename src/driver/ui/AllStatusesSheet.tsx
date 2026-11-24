"use client";
// Sheet with every status of the Vehicle Class, opened by the ALL STATUSES button of the status dock (Req 15.3, 15.12,
// 33.21, 45.1, 45.2, 45.10). It is the shared `Dialog` (Radix) and shows the same buttons, in the same order and with the
// same `StatusButton` as the Main screen. A tap goes through `onTapStatus` (`controller.tapStatus`), exactly as on Main
// and in the dock, inside the screen's ghost-tap guard (React events from the portal bubble to the screen root).
import type { RefObject } from "react";
import { driverLabels } from "../../copy/terms";
import { StatusButton } from "../../ui/StatusButton";
import { Dialog } from "../../ui/primitives/Dialog";
import type { DriverController, DriverViewModel } from "./driver-controller";
import styles from "./AllStatusesSheet.module.css";
export interface AllStatusesSheetProps {
  controller: DriverController;
  view: DriverViewModel;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onTapStatus?: (code: number) => void;
  returnFocusTo: RefObject<HTMLElement | null>;
}
export interface AllStatusesGridProps {
  controller: DriverController;
  view: DriverViewModel;
  /** Called when a status is activated. The sheet closes first and then the status is sent. */
  onChoose: (code: number) => void;
}

/** Every status button of the Vehicle Class, in Main order, as `StatusButton`s of 64 px (Req 5.1, 5.11, 45.1). */
export function AllStatusesGrid({ controller, view, onChoose }: AllStatusesGridProps) {
  const count = view.buttons.length;
  return (
    <div className={styles.grid} data-screen="AllStatusesSheet" data-buttons={count}>
      {view.buttons.map((b, i) => {
        const state = view.buttonsDisabled ? "disabled" : view.pressedKey === b.key ? "pressed" : "idle";
        return (
          <div
            key={b.key}
            className={styles.cell}
            data-wide={count % 2 === 1 && i === count - 1 ? "true" : undefined}
            onPointerDown={() => controller.pointerDown(b.key)}
            onPointerUp={() => controller.pointerEnd()}
            onPointerCancel={() => controller.pointerEnd()}
          >
            <StatusButton className={styles.status} status={b.key} label={b.label} state={state} onActivate={() => onChoose(b.code)} />
          </div>
        );
      })}
    </div>
  );
}

export function AllStatusesSheet({ controller, view, open, onOpenChange, onTapStatus, returnFocusTo }: AllStatusesSheetProps) {
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={driverLabels.allStatusesTitle}
      closeLabel={driverLabels.allStatusesClose}
      returnFocusTo={returnFocusTo}
    >
      <AllStatusesGrid
        controller={controller}
        view={view}
        onChoose={(code) => {
          onOpenChange(false);
          onTapStatus?.(code);
        }}
      />
    </Dialog>
  );
}
