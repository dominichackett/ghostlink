"use client";
// First-launch call sign selection (Req 4.1, 4.2). Skipped when a call sign is stored (Req 4.3).
// The list comes from the configured call signs; each choice is one 64 px tap target.

import { callSignSelectHint, driverLabels, noCallSignsMessage, terms } from "../../copy/terms";
import { CallSign } from "../../ui/CallSign";
import { Code } from "../../ui/Code";
import { Icon } from "../../ui/icons/Icon";
import type { IconId } from "../../ui/icons/registry";
import type { DriverViewModel } from "./driver-controller";
import styles from "./CallSignSelect.module.css";

export interface CallSignSelectProps {
  view: DriverViewModel;
  onSelect: (callSign: string) => void;
}

const KIND_ICON: Record<"DUMP" | "READY_MIX", IconId> = { DUMP: "dump-truck", READY_MIX: "mixer-truck" };

export function CallSignSelect({ view, onSelect }: CallSignSelectProps) {
  const choices = view.callSignChoices;
  return (
    <main className={styles.screen} data-screen="CallSignSelect">
      <header className={styles.header}>
        <h1 tabIndex={-1} className={styles.title}>{driverLabels.callSignSelectTitle}</h1>
        <p className={styles.hint}>{choices.length > 0 ? callSignSelectHint() : noCallSignsMessage()}</p>
      </header>
      <ul className={styles.list} aria-label={terms.callSign}>
        {choices.map((c) => (
          <li key={c.callSign} className={styles.item}>
            <button type="button" className={styles.choice} onClick={() => onSelect(c.callSign)}>
              {c.kind ? <Icon id={KIND_ICON[c.kind]} size="xl" className={styles.icon} /> : null}
              <CallSign className={styles.name}>{c.callSign}</CallSign>
              <Code className={styles.vehicle}>{c.vehicleClass}</Code>
            </button>
          </li>
        ))}
      </ul>
    </main>
  );
}
