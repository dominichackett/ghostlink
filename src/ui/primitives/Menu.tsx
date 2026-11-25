import type { ReactNode } from "react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import overlay from "./OverlaySurface.module.css";
import styles from "./Menu.module.css";

export interface MenuItemSpec {
  id: string;
  label: string;
  onSelect: () => void;
  disabled?: boolean;
}

export interface MenuProps {
  /** Element that opens the menu. It must be focusable and carry its own label. */
  trigger: ReactNode;
  items: readonly (MenuItemSpec | "separator")[];
  align?: "start" | "center" | "end";
}

/** Dropdown menu on Radix DropdownMenu. Radius 3, overlay elevation (Req 41.4, 42.6, 42.7). */
export function Menu({ trigger, items, align = "start" }: MenuProps) {
  return (
    // Not modal: a modal menu hides the whole page with aria-hidden while its trigger stays focusable, which axe fails
    // (aria-hidden-focus). The menu still closes on Escape and on a click outside, and arrow keys move within it.
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger asChild>{trigger}</DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content className={`${overlay.surface} ${styles.content}`} align={align} sideOffset={4}>
          {items.map((item, i) =>
            item === "separator" ? (
              <DropdownMenu.Separator key={`sep-${i}`} className={styles.separator} />
            ) : (
              <DropdownMenu.Item
                key={item.id}
                className={overlay.item}
                disabled={item.disabled}
                onSelect={item.onSelect}
              >
                {item.label}
              </DropdownMenu.Item>
            ),
          )}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
