import { formatCount } from "../../copy/format";
import { counterLabels } from "../../copy/terms";
import { Num } from "../../ui/Num";
import type { SessionCounts } from "../fleet-state";
import { counterView, type CounterGroup } from "./frame-model";
import styles from "./CountersBar.module.css";

export interface CountersBarProps {
  counts: SessionCounts;
}

const GROUP_LABEL: Record<CounterGroup["id"], string> = {
  status: counterLabels.status,
  beacons: counterLabels.beacons,
  acks: counterLabels.acks,
};

/**
 * Footer counters: valid and discarded frames, then the Channel counts of status frames, beacons and Ticket ACKs, each
 * kept apart and never added together (Req 6.6, 6.7, 27.4, 32.21).
 */
export function CountersBar({ counts }: CountersBarProps) {
  const v = counterView(counts);
  return (
    <ul className={styles.bar} aria-label={counterLabels.group}>
      <li className={styles.group}>
        <span className={styles.name}>{counterLabels.framesOk}</span>
        <Num value={formatCount(v.valid)} />
        <span className={styles.name}>{counterLabels.discarded}</span>
        <Num value={formatCount(v.discarded)} />
      </li>
      {v.groups.map((g) => (
        <li key={g.id} className={styles.group} data-group={g.id}>
          <span className={styles.name}>{GROUP_LABEL[g.id]}</span>
          <span className={styles.channel}>{counterLabels.radio}</span>
          <Num value={formatCount(g.radio)} />
          <span className={styles.channel}>{counterLabels.internet}</span>
          <Num value={formatCount(g.internet)} />
        </li>
      ))}
    </ul>
  );
}
