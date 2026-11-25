"use client";

import { useEffect, useRef, useState } from "react";
import { dashboardLabels } from "../../copy/terms";
import { VisuallyHidden } from "../../ui/primitives/VisuallyHidden";

export interface ConnectionAnnouncerProps {
  online: boolean;
}

/**
 * The one live region for the Sync Server connection (Req 46.11, 49.1). It speaks when the connection is lost and when
 * it returns, once each, and not on the first render. The panels show their own offline text, which is not live, so a
 * lost connection is not announced by every panel at once.
 */
export function ConnectionAnnouncer({ online }: ConnectionAnnouncerProps) {
  const was = useRef(online);
  const lost = useRef(false);
  const [message, setMessage] = useState({ seq: 0, text: "" });
  useEffect(() => {
    if (online === was.current) return;
    was.current = online;
    if (!online) {
      lost.current = true;
      setMessage((m) => ({ seq: m.seq + 1, text: dashboardLabels.connectionLost }));
    } else if (lost.current) {
      lost.current = false;
      setMessage((m) => ({ seq: m.seq + 1, text: dashboardLabels.connectionRestored }));
    }
  }, [online]);
  return (
    <VisuallyHidden role="status" aria-atomic="false" data-part="connection-announcer">
      {message.text ? <span key={message.seq}>{message.text}</span> : null}
    </VisuallyHidden>
  );
}
