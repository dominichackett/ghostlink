import * as RadixSwitch from "@radix-ui/react-switch";
import styles from "./Switch.module.css";

export interface SwitchProps {
  checked?: boolean;
  defaultChecked?: boolean;
  onCheckedChange?: (checked: boolean) => void;
  disabled?: boolean;
  id?: string;
  /** Accessible name when no visible label is associated. */
  label?: string;
  /** Visible state words. Defaults to ON and OFF. */
  onText?: string;
  offText?: string;
}

/** Switch on Radix Switch. The state is shown as text beside the track (Req 41.4, 49.2). */
export function Switch({
  checked, defaultChecked, onCheckedChange, disabled, id, label, onText = "ON", offText = "OFF",
}: SwitchProps) {
  const isControlled = checked !== undefined;
  return (
    <RadixSwitch.Root
      id={id}
      className={styles.root}
      checked={checked}
      defaultChecked={defaultChecked}
      onCheckedChange={onCheckedChange}
      disabled={disabled}
      aria-label={label}
    >
      <span className={styles.track}>
        <RadixSwitch.Thumb className={styles.thumb} />
      </span>
      <span className={styles.state} aria-hidden>
        {isControlled ? (checked ? onText : offText) : `${onText}/${offText}`}
      </span>
    </RadixSwitch.Root>
  );
}
