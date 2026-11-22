import type { ReactNode } from "react";
import { STATE_LABELS, type ComponentState } from "../../copy/styleguide";
import styles from "./StyleGuide.module.css";

export interface StateCellProps {
  state: ComponentState;
  /** Extra caption text before the state name, for example `PRIMARY`. */
  name?: string;
  /** Draws the focus outline of `:focus-visible` around the child, because a screenshot cannot hold real focus. */
  focus?: boolean;
  wide?: boolean;
  /** Class that sets the width of the demo area. */
  sizeClass?: string;
  children: ReactNode;
}

/** One component in one state with a caption. */
export function StateCell({ state, name, focus, wide, sizeClass, children }: StateCellProps) {
  const caption = name ? `${name} ${STATE_LABELS[state]}` : STATE_LABELS[state];
  return (
    <figure className={[styles.cell, wide ? styles["cell-wide"] : "", sizeClass ?? ""].filter(Boolean).join(" ")} data-state={state}>
      {focus ? <div className={styles["focus-ring"]}>{children}</div> : children}
      <figcaption className={styles.caption}>{caption}</figcaption>
    </figure>
  );
}
