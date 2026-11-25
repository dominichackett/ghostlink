"use client";
// AUDIO_FAULT screen: the audio subsystem failed to start, so transmission is disabled (Req 1.6).
// The only action is a reload, which retries audio initialisation.

import { driverLabels } from "../../copy/terms";
import { Button } from "../../ui/Button";
import { Icon } from "../../ui/icons/Icon";
import styles from "./AudioFault.module.css";

export interface AudioFaultProps {
  /** Message from the controller, in the form object, condition, action. */
  message: string;
}

export function AudioFault({ message }: AudioFaultProps) {
  return (
    <main className={styles.screen} data-screen="AudioFault">
      <h1 tabIndex={-1} className={styles.title} data-severity="critical">
        <Icon id="severity-critical" size="xl" className={styles.icon} />
        <span>{driverLabels.audioFaultTitle}</span>
      </h1>
      <p className={styles.message} role="alert">{message}</p>
      <Button variant="primary" className={styles.action} onClick={() => window.location.reload()}>
        <Icon id="refresh-cw" size="md" />
        <span>{driverLabels.reload}</span>
      </Button>
    </main>
  );
}
