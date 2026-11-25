"use client";
// One-touch Main screen (design.md, Main screen; Req 5.1-5.14, 17.1-17.4, 22.9, 24.3, 25.1-25.4, 33.3, 45.1-45.14).
// Composed from the design system: StatusButton, IndicatorStrip, TicketCard, ThemeToggle, IconButton (menu) and CallSign.
// Portrait stacks header, summary and the button grid. Landscape puts the summary left and the grid right.

import { useRef, useState } from "react";
import { callSignNotProvisionedMessage, driverLabels, driverScreenNames } from "../../copy/terms";
import { VisuallyHidden } from "../../ui/primitives/VisuallyHidden";
import { CallSign } from "../../ui/CallSign";
import { IndicatorStrip } from "../../ui/IndicatorStrip";
import { StatusButton } from "../../ui/StatusButton";
import { ThemeToggle } from "../../ui/ThemeToggle";
import { TicketCard } from "../../ui/TicketCard";
import type { DriverController, DriverViewModel } from "./driver-controller";
import { MenuSheet } from "./MenuSheet";
import { Notices } from "./Notices";
import { RouteDialog } from "./RouteSelector";
import type { ScreenRouter } from "./screen-router";
import { StatusBlock } from "./StatusBlock";
import styles from "./Main.module.css";

export interface MainProps {
  controller: DriverController;
  view: DriverViewModel;
  router: ScreenRouter;
  /** Message of the last status that could not be sent or opened. */
  notice: string | null;
  onTapStatus: (code: number) => void;
}

export function Main({ controller, view, router, notice, onTapStatus }: MainProps) {
  const [routeOpen, setRouteOpen] = useState(false);
  const routeOpener = useRef<HTMLElement | null>(null);
  const count = view.buttons.length;
  const ticket = view.activeTicket;
  const canDirections = router.has("directions");
  const openDirections = canDirections ? () => void router.open("directions") : undefined;
  const openTicketView = router.has("ticketView") ? () => void router.open("ticketView") : undefined;

  return (
    <main className={styles.main} data-screen="Main" data-buttons={count}>
      <div className={styles.summary} data-part="summary">
        {/* First in reading order. Hidden visually, so the layout and the snapshots do not change (Req 49.1). */}
        <VisuallyHidden asChild>
          <h1 tabIndex={-1}>{driverScreenNames.Main}</h1>
        </VisuallyHidden>
        <header className={styles.header}>
          {view.callSign ? <CallSign className={styles["call-sign"]}>{view.callSign}</CallSign> : <span />}
          <div className={styles.actions}>
            <ThemeToggle
              app="driver"
              theme={view.settings.theme === "day" ? "driver-day" : "driver-night"}
              onThemeChange={() => controller.toggleTheme()}
            />
            <MenuSheet controller={controller} view={view} notice={notice} onDirections={openDirections} />
          </div>
        </header>

        <StatusBlock
          view={view}
          onOpenRoute={() => {
            routeOpener.current = document.activeElement as HTMLElement | null;
            setRouteOpen(true);
          }}
        />

        <IndicatorStrip
          variant="compact"
          transport={view.transport.transport ?? (view.online ? "INTERNET" : "VHF")}
          gpsFixAgeS={view.gps.status === "FIX" ? (view.gps.fixAgeSec ?? 0) : null}
          beaconing={view.beaconing}
          gpsWarning={view.noGpsFixIndicator ? driverLabels.stripNoFix : undefined}
          beaconingWarning={view.wakeLockWarning ? driverLabels.stripMayLock : undefined}
          onTogglePause={() => (view.beaconing === "PAUSED" ? controller.resumeBeacon() : controller.pauseBeacon())}
        />

        {ticket ? (
          <TicketCard
            ticketId={ticket.ticketId}
            revision={ticket.revision}
            customer={ticket.customer}
            jobSite={ticket.jobSite}
            volumeTenths={ticket.volumeTenths}
            onDirections={openDirections}
            onOpen={openTicketView}
            className={styles.ticket}
          />
        ) : null}
      </div>

      {view.callSignProvisioned ? (
        <div className={styles.grid} data-part="status-buttons">
          {view.buttons.map((b, i) => {
            const state = view.buttonsDisabled ? "disabled" : view.pressedKey === b.key ? "pressed" : "idle";
            const wide = count > 1 && count % 2 === 1 && i === count - 1;
            return (
              <div
                key={b.key}
                className={styles.cell}
                data-wide={wide ? "true" : undefined}
                onPointerDown={() => controller.pointerDown(b.key)}
                onPointerUp={() => controller.pointerEnd()}
                onPointerCancel={() => controller.pointerEnd()}
              >
                <StatusButton
                  className={styles.status}
                  status={b.key}
                  label={b.label}
                  state={state}
                  onActivate={() => onTapStatus(b.code)}
                />
              </div>
            );
          })}
        </div>
      ) : (
        <p className={styles.unprovisioned} role="alert">
          {callSignNotProvisionedMessage(view.callSign ?? "")}
        </p>
      )}

      <div className={styles.notices}>
        <Notices view={view} notice={notice} onEnableRx={() => void controller.enableRx()} mode="primary" />
      </div>

      <RouteDialog
        open={routeOpen}
        onOpenChange={setRouteOpen}
        route={view.route}
        onChange={(r) => controller.setRoute(r)}
        returnFocusTo={routeOpener}
      />
    </main>
  );
}
