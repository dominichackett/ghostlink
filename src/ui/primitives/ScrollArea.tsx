import type { CSSProperties, ReactNode } from "react";
import * as RadixScrollArea from "@radix-ui/react-scroll-area";
import styles from "./ScrollArea.module.css";

export interface ScrollAreaProps {
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
  horizontal?: boolean;
}

/** Scroll container on Radix ScrollArea with token-styled bars (Req 41.4). */
export function ScrollArea({ children, className, style, horizontal = false }: ScrollAreaProps) {
  return (
    <RadixScrollArea.Root className={[styles.root, className].filter(Boolean).join(" ")} style={style}>
      <RadixScrollArea.Viewport className={styles.viewport}>{children}</RadixScrollArea.Viewport>
      <RadixScrollArea.Scrollbar className={styles.scrollbar} orientation="vertical">
        <RadixScrollArea.Thumb className={styles.thumb} />
      </RadixScrollArea.Scrollbar>
      {horizontal ? (
        <RadixScrollArea.Scrollbar className={styles.scrollbar} orientation="horizontal">
          <RadixScrollArea.Thumb className={styles.thumb} />
        </RadixScrollArea.Scrollbar>
      ) : null}
    </RadixScrollArea.Root>
  );
}
