import type { ReactNode } from "react";
import { formLabels as F } from "../../copy/settings-forms";
import { Button } from "../../ui/Button";
import { PanelState } from "../../ui/PanelState";
import type { PanelStateKind } from "../../copy/panel-states";

export interface EntryStateProps {
  kind: PanelStateKind;
  /** Text that names the form and the condition (Req 10.13). */
  message: string;
  /** Retry for an error or an offline state. */
  onRetry?: () => void;
  /** A next action of an empty state, for example Add. */
  action?: ReactNode;
}

/**
 * The designed empty, loading, error and offline state of a Settings form, with a text message that names the form and
 * the condition, and the next action (Req 10.13). It is the console's `PanelState`, so a loading form shows a placeholder
 * with the shape of the content and not a spinner alone.
 */
export function EntryState({ kind, message, onRetry, action }: EntryStateProps) {
  return (
    <PanelState
      panel="logs"
      state={kind}
      message={message}
      action={action ?? (onRetry ? <Button onClick={onRetry}>{F.retry}</Button> : undefined)}
      placeholderRows={5}
      placeholderColumns={4}
    />
  );
}
