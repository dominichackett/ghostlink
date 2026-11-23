import { formatCode } from "../copy/format";
import { cx } from "./cx";
import styles from "./Code.module.css";

export interface CodeProps {
  children: string;
  className?: string;
}

/** Monospace upper-case code, for example a Return Reason Code (Req 43.5). */
export function Code({ children, className }: CodeProps) {
  return <span className={cx(styles.code, className)}>{formatCode(children)}</span>;
}

/** Monospace upper-case call sign (Req 43.5). */
export function CallSign({ children, className }: CodeProps) {
  return <span className={cx(styles.code, styles["call-sign"], className)}>{formatCode(children)}</span>;
}
