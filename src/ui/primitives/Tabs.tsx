import type { ReactNode } from "react";
import * as RadixTabs from "@radix-ui/react-tabs";
import styles from "./Tabs.module.css";

export interface TabSpec {
  id: string;
  label: string;
  content: ReactNode;
  disabled?: boolean;
}

export interface TabsProps {
  tabs: readonly TabSpec[];
  value?: string;
  defaultValue?: string;
  onValueChange?: (id: string) => void;
  /** Accessible name of the tab list. */
  label: string;
  /**
   * `vertical` puts the list in a column at the left (`--layout-nav` wide) and the active panel beside it, which scrolls
   * inside its frame. Up and Down move between tabs. Default `horizontal`.
   */
  orientation?: "horizontal" | "vertical";
}

/** Tabs on Radix Tabs. The active tab is marked by text weight and an edge, not by colour alone (Req 41.4). */
export function Tabs({ tabs, value, defaultValue, onValueChange, label, orientation = "horizontal" }: TabsProps) {
  return (
    <RadixTabs.Root
      className={styles.root}
      orientation={orientation}
      value={value}
      defaultValue={value === undefined ? (defaultValue ?? tabs[0]?.id) : undefined}
      onValueChange={onValueChange}
    >
      {/* tabIndex -1: Radix makes the list itself a tab stop (with outline none), which leaves one stop with no focus ring
          (UI-49.3). The active tab is the one stop of the group. */}
      <RadixTabs.List className={styles.list} aria-label={label} tabIndex={-1}>
        {tabs.map((t) => (
          <RadixTabs.Trigger key={t.id} value={t.id} disabled={t.disabled} className={styles.trigger}>
            {t.label}
          </RadixTabs.Trigger>
        ))}
      </RadixTabs.List>
      {tabs.map((t) => (
        <RadixTabs.Content key={t.id} value={t.id} className={styles.panel}>
          {t.content}
        </RadixTabs.Content>
      ))}
    </RadixTabs.Root>
  );
}
