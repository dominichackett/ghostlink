import * as RadixSelect from "@radix-ui/react-select";
import { Icon } from "../icons/Icon";
import overlay from "./OverlaySurface.module.css";
import styles from "./Select.module.css";

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface SelectProps {
  options: readonly SelectOption[];
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  /** Accessible name when no visible label is associated. */
  label?: string;
  id?: string;
  disabled?: boolean;
  invalid?: boolean;
  describedBy?: string;
  /** Text shown in the trigger while no option is chosen (`value` is empty). */
  emptyText?: string;
}

/** Select on Radix Select. The chosen item is marked by a check icon as well as highlight (Req 41.4). */
export function Select({
  options, value, defaultValue, onValueChange, label, id, disabled, invalid, describedBy, emptyText,
}: SelectProps) {
  return (
    <RadixSelect.Root value={value} defaultValue={defaultValue} onValueChange={onValueChange} disabled={disabled}>
      <RadixSelect.Trigger
        id={id}
        className={styles.trigger}
        aria-label={label}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
      >
        {emptyText !== undefined && !value && !defaultValue ? <span className={styles.empty}>{emptyText}</span> : null}
        <RadixSelect.Value />
        <RadixSelect.Icon asChild>
          <Icon id="chevron-down" size="sm" />
        </RadixSelect.Icon>
      </RadixSelect.Trigger>
      <RadixSelect.Portal>
        <RadixSelect.Content className={`${overlay.surface} ${styles.content}`} position="popper" sideOffset={4}>
          <RadixSelect.Viewport>
            {options.map((o) => (
              <RadixSelect.Item key={o.value} value={o.value} disabled={o.disabled} className={overlay.item}>
                <RadixSelect.ItemText>{o.label}</RadixSelect.ItemText>
                <RadixSelect.ItemIndicator className={styles.indicator}>
                  <Icon id="check" size="sm" />
                </RadixSelect.ItemIndicator>
              </RadixSelect.Item>
            ))}
          </RadixSelect.Viewport>
        </RadixSelect.Content>
      </RadixSelect.Portal>
    </RadixSelect.Root>
  );
}
