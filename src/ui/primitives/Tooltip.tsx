import type { ReactNode } from "react";
import * as RadixTooltip from "@radix-ui/react-tooltip";
import overlay from "./OverlaySurface.module.css";
import styles from "./Tooltip.module.css";

export interface TooltipProps {
  /** Text shown in the tooltip. It supplements, and never replaces, a visible or aria label. */
  content: string;
  children: ReactNode;
  delayMs?: number;
}

/** Tooltip on Radix Tooltip. Overlay elevation, radius 3 (Req 41.4, 42.7). */
export function Tooltip({ content, children, delayMs = 400 }: TooltipProps) {
  return (
    <RadixTooltip.Provider delayDuration={delayMs}>
      <RadixTooltip.Root>
        <RadixTooltip.Trigger asChild>{children}</RadixTooltip.Trigger>
        <RadixTooltip.Portal>
          <RadixTooltip.Content className={`${overlay.surface} ${styles.content}`} sideOffset={4}>
            {content}
          </RadixTooltip.Content>
        </RadixTooltip.Portal>
      </RadixTooltip.Root>
    </RadixTooltip.Provider>
  );
}
