import * as RadixSelect from "@radix-ui/react-select";
import { Icon } from "../icons/Icon";
import overlay from "./OverlaySurface.module.css";
import styles from "./Select.module.css";

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
  /**
   * Heading of the group the option belongs to. Options with the same heading must be adjacent. Options without one
   * are listed ungrouped.
   */
  group?: string;
}

/** Options split into runs of the same `group`, in order. A run without a group has `label` undefined. */
export function groupOptions(options: readonly SelectOption[]): Array<{ label?: string; options: SelectOption[] }> {
  const runs: Array<{ label?: string; options: SelectOption[] }> = [];
  for (const o of options) {
    const last = runs[runs.length - 1];
    if (last && last.label === o.group) last.options.push(o);
    else runs.push({ label: o.group, options: [o] });
  }
  return runs;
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
            {groupOptions(options).map((run, i) => {
              const items = run.options.map((o) => (
                <RadixSelect.Item key={o.value} value={o.value} disabled={o.disabled} className={overlay.item}>
                  <RadixSelect.ItemText>{o.label}</RadixSelect.ItemText>
                  <RadixSelect.ItemIndicator className={styles.indicator}>
                    <Icon id="check" size="sm" />
                  </RadixSelect.ItemIndicator>
                </RadixSelect.Item>
              ));
              return run.label === undefined ? (
                items
              ) : (
                <RadixSelect.Group key={`${i}-${run.label}`}>
                  <RadixSelect.Label className={styles.group}>{run.label}</RadixSelect.Label>
                  {items}
                </RadixSelect.Group>
              );
            })}
          </RadixSelect.Viewport>
        </RadixSelect.Content>
      </RadixSelect.Portal>
    </RadixSelect.Root>
  );
}
