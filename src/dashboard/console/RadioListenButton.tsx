import { Button } from "../../ui/Button";
import { Icon } from "../../ui/icons/Icon";
import type { ListenControlView } from "./header-controls";
import styles from "./ConsoleHeader.module.css";

export interface RadioListenButtonProps {
  view: ListenControlView;
  /** LISTEN, RESUME LISTENING and RETRY. Must run inside the click handler so the browser allows the microphone. */
  onListen: () => void;
  onStop: () => void;
}

/**
 * Dispatch radio control of the header. One button per state: LISTEN, RESUME LISTENING (the choice was remembered but
 * nothing starts by itself), STARTING, STOP LISTENING, and RETRY after a refused microphone with the error text beside
 * it (Req 2.6). The radio lamp next to it shows listening and busy.
 */
export function RadioListenButton({ view, onListen, onStop }: RadioListenButtonProps) {
  return (
    <>
      {view.error ? (
        <span className={styles.notice} role="alert" title={view.error}>{view.error}</span>
      ) : null}
      <Button
        variant={view.action === "stop" ? "secondary" : "primary"}
        data-action={view.action}
        disabled={view.disabled}
        onClick={view.action === "stop" ? onStop : onListen}
      >
        <Icon id={view.icon} size="sm" />
        <span>{view.label}</span>
      </Button>
    </>
  );
}
