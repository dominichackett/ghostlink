"use client";
// Directions Screen (task 18.3; Req 15.2-15.15, 33.16, 33.21, 43.4, 45.1, 45.2, 45.8, 45.13, 48.4, 48.6, 49.3, 49.5, 49.7).
// Opens only when the driver taps Directions. The destination is the Active Ticket's site, else the selected route
// destination (`controller.directionsDestination`). Online: links to Google Maps, Apple Maps and Waze, which the driver
// taps; the app never fetches them. Offline: distance, a bearing arrow turned by bearing minus device heading, and the ETA,
// all computed on the device. No coordinates: a message only. Dismiss returns to Main with one tap. The status dock keeps
// four status buttons available, and GPS telemetry and transmission continue because they do not depend on this screen.

import { useLayoutEffect, useRef } from "react";
import { formatCode } from "../../copy/format";
import { directionsLabels, directionsNoPositionMessage } from "../../copy/terms";
import { Button } from "../../ui/Button";
import { Icon } from "../../ui/icons/Icon";
import { Num } from "../../ui/Num";
import type { NavApp } from "../../geo/deeplink";
import { buildDirectionsModel, unwrapAngle, type NavLink, type OfflineDirectionsText } from "../ticket-screens";
import type { DriverScreenProps } from "./screen-router";
import { StatusDock } from "./StatusDock";
import { useGhostTapGuard } from "./use-ghost-tap-guard";
import styles from "./Directions.module.css";

const APP_TEXT: Record<NavApp, { short: string; name: string }> = {
  google: { short: directionsLabels.google, name: directionsLabels.googleName },
  apple: { short: directionsLabels.apple, name: directionsLabels.appleName },
  waze: { short: directionsLabels.waze, name: directionsLabels.wazeName },
};

/**
 * Arrow turned by bearing minus device heading. The angle is set as a CSS custom property on the element, which the
 * style sheet turns into the rotation, and it follows the shortest way round. The transition is removed under
 * `prefers-reduced-motion` (Req 45.13, 49.5).
 */
function BearingArrow({ text }: { text: OfflineDirectionsText }) {
  const ref = useRef<HTMLDivElement>(null);
  const turn = useRef<number | null>(null);
  useLayoutEffect(() => {
    const next = unwrapAngle(turn.current, text.arrowDeg);
    turn.current = next;
    ref.current?.style.setProperty("--arrow-turn", `${next}deg`);
  }, [text.arrowDeg]);
  return (
    <div ref={ref} className={styles.arrow} role="img" aria-label={text.label} data-part="arrow" data-angle={Math.round(text.arrowDeg)}>
      <Icon id="arrow-up" size="xxl" />
    </div>
  );
}

function Links({ links }: { links: NavLink[] }) {
  return (
    <div className={styles.links} data-part="links">
      <p className={styles["links-label"]}>{directionsLabels.openIn}</p>
      <div className={styles["links-row"]}>
        {links.map((l) => (
          <a
            key={l.app}
            className={styles.link}
            href={l.url}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`${directionsLabels.openIn} ${APP_TEXT[l.app].name}`}
          >
            {APP_TEXT[l.app].short}
          </a>
        ))}
      </div>
    </div>
  );
}

export function Directions({ controller, view, onClose, onTapStatus, notice }: DriverScreenProps) {
  const guard = useGhostTapGuard();
  const model = buildDirectionsModel({
    destination: controller.directionsDestination(),
    position: view.position,
    online: view.online,
  });

  return (
    <main className={styles.screen} data-screen="Directions" data-mode={model.kind === "READY" ? (model.online ? "online" : "offline") : "none"} {...guard}>
      <header className={styles.header}>
        <h1 tabIndex={-1} className={styles.title}>{directionsLabels.title}</h1>
        <Button className={styles.dismiss} onClick={onClose}>
          {directionsLabels.dismiss}
        </Button>
      </header>

      {model.kind === "READY" ? (
        <div className={styles.destination} data-part="destination">
          <Icon id="map-pin" size="lg" className={styles.pin} />
          <div className={styles["destination-text"]}>
            <span className={styles.label}>{directionsLabels.destination}</span>
            <span className={styles.name}>{formatCode(model.destinationName)}</span>
          </div>
        </div>
      ) : null}

      <div className={styles.body} data-part="body">
        {model.kind === "NO_COORDINATES" ? (
          <p className={styles.message} role="status" data-part="no-coordinates">
            <Icon id="severity-info" size="md" className={styles["message-icon"]} />
            <span>{model.message}</span>
          </p>
        ) : model.noPosition ? (
          <p className={styles.message} role="status" data-part="no-position">
            <Icon id="satellite" size="md" className={styles["message-icon"]} />
            <span>{directionsNoPositionMessage()}</span>
          </p>
        ) : model.online ? (
          <Links links={model.links} />
        ) : model.offline ? (
          <div className={styles.offline} data-part="offline">
            <BearingArrow text={model.offline} />
            <dl className={styles.stats}>
              <div className={styles.stat}>
                <dt className={styles.label}>{directionsLabels.distance}</dt>
                <dd className={styles.figure} data-field="distance"><Num value={model.offline.distance} /></dd>
              </div>
              <div className={styles.stat}>
                <dt className={styles.label}>{directionsLabels.bearing}</dt>
                <dd className={styles.figure} data-field="bearing"><Num value={model.offline.bearing} /></dd>
              </div>
              <div className={styles.stat}>
                <dt className={styles.label}>{directionsLabels.eta}</dt>
                <dd className={styles.figure} data-field="eta"><Num value={model.offline.eta} /></dd>
              </div>
            </dl>
          </div>
        ) : null}
      </div>

      <StatusDock controller={controller} view={view} onTapStatus={onTapStatus} notice={notice} className={styles.dock} />
    </main>
  );
}
