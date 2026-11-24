import { formatCode, formatQuantity } from "../copy/format";
import { terms } from "../copy/terms";
import { Button } from "./Button";
import { Icon } from "./icons/Icon";
import { Code } from "./Code";
import { Num } from "./Num";
import { cx } from "./cx";
import styles from "./TicketCard.module.css";

export interface TicketCardProps {
  ticketId: number;
  revision: number;
  customer: string;
  jobSite: string;
  /** Volume in integer tenths of a cubic metre. */
  volumeTenths: number;
  /** Opens the Directions Screen. The button is hidden when the ticket has no destination action. */
  onDirections?: () => void;
  className?: string;
}

/** Active Ticket summary with a 48 px Directions button (Req 45.14). */
export function TicketCard({ ticketId, revision, customer, jobSite, volumeTenths, onDirections, className }: TicketCardProps) {
  return (
    <section className={cx(styles.card, className)} aria-label={`Active ${terms.ticket}`}>
      <div className={styles.text}>
        <p className={styles.line}>
          <span className={styles.name}>{formatCode(terms.ticket)}</span>{" "}
          <Code>{String(ticketId)}</Code> <span className={styles.rev}>r{revision}</span>{" "}
          <span className={styles.customer} data-label="customer">{formatCode(customer)}</span>
        </p>
        <p className={styles.line}>
          <Num value={formatQuantity(volumeTenths, "m³")} /> <span className={styles.site} data-label="job-site">{formatCode(jobSite)}</span>
        </p>
      </div>
      {onDirections ? (
        <Button className={styles.directions} onClick={onDirections}>
          <Icon id="navigation" size="md" />
          <span>DIRECTIONS</span>
        </Button>
      ) : null}
    </section>
  );
}
