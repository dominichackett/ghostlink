import { Button } from "../../ui/Button";
import { Icon } from "../../ui/icons/Icon";
import type { ListenControlView } from "./header-controls";

export interface RadioListenButtonProps {
  view: ListenControlView;
  /** LISTEN and RESUME LISTENING. Must run inside the click handler so the browser allows the microphone. */
  onListen: () => void;
  onStop: () => void;
}

/**
 * Dispatch radio control of the header. One button per state: LISTEN, RESUME LISTENING (the choice was remembered but
 * nothing starts by itself), STARTING and STOP LISTENING. After a refused microphone the header keeps only the short
 * state in the radio lamp, and the full message with RETRY is the `MicErrorStrip` under the header (Req 2.6).
 */
export function RadioListenButton({ view, onListen, onStop }: RadioListenButtonProps) {
  if (view.action === "retry") return null;
  return (
    <Button
      variant={view.action === "stop" ? "secondary" : "primary"}
      data-action={view.action}
      disabled={view.disabled}
      onClick={view.action === "stop" ? onStop : onListen}
    >
      <Icon id={view.icon} size="sm" />
      <span>{view.label}</span>
    </Button>
  );
}
