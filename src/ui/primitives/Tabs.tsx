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
}

/** Tabs on Radix Tabs. The active tab is marked by text weight and a bottom edge, not by colour alone (Req 41.4). */
export function Tabs({ tabs, value, defaultValue, onValueChange, label }: TabsProps) {
  return (
    <RadixTabs.Root value={value} defaultValue={value === undefined ? (defaultValue ?? tabs[0]?.id) : undefined} onValueChange={onValueChange}>
      <RadixTabs.List className={styles.list} aria-label={label}>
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
