import { Fragment, type ReactNode } from "react";
import styles from "./SettingsFields.module.css";

/** A date, a 24-hour time, or a time with the zone `AST (UTC-4)`: `2025-03-12 14:05`, `18:05:09 AST (UTC-4)`. */
const TIME_TEXT = /(?:\d{4}-\d{2}-\d{2} )?\d{2}:\d{2}(?::\d{2})?(?: AST \(UTC-4\))?/g;

/**
 * The text of a message with every time in it set in the monospace face with tabular figures, so a time in a sentence,
 * such as the end of a Lockout, is not set in the body font (UI-43.4, Req 43.4). The words stay as they are.
 */
export function MonoTimes({ text }: { text: string }): ReactNode {
  const parts: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(TIME_TEXT)) {
    const at = m.index ?? 0;
    if (at > last) parts.push(<Fragment key={`t${last}`}>{text.slice(last, at)}</Fragment>);
    parts.push(<span key={`m${at}`} className={styles.mono} data-part="time">{m[0]}</span>);
    last = at + m[0].length;
  }
  if (last < text.length) parts.push(<Fragment key={`t${last}`}>{text.slice(last)}</Fragment>);
  return <>{parts}</>;
}
