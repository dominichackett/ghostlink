import { Button } from "../../ui/Button";
import { Icon } from "../../ui/icons/Icon";
import type { ListenControlView } from "./header-controls";
import styles from "./MicErrorStrip.module.css";

export interface MicErrorStripProps {
  view: ListenControlView;
  /** RETRY. Must run inside the click handler so the browser allows the microphone. */
  onRetry: () => void;
}

/** True while the microphone or the decoder failed and the strip shows (Req 2.6). */
export function micErrorShown(view: ListenControlView): boolean {
  return view.action === "retry" && view.error !== null;
}

/**
 * Alert strip directly under the 40 px header. It carries the full Req 2.6 message with RETRY and exists only while the
 * error is active, so the header keeps just the short state in the radio lamp. The text wraps instead of clipping.
 */
export function MicErrorStrip({ view, onRetry }: MicErrorStripProps) {
  if (!micErrorShown(view)) return null;
  return (
    <div className={styles.strip} role="alert" data-part="mic-error">
      <Icon id="severity-critical" size="sm" />
      <span className={styles.text}>{view.error}</span>
      <Button className={styles.retry} onClick={onRetry}>{view.label}</Button>
    </div>
  );
}
