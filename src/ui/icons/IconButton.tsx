import type { ButtonHTMLAttributes } from "react";
import { Icon, type IconSize } from "./Icon";
import type { IconId } from "./registry";
import styles from "./IconButton.module.css";

export interface IconButtonProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "aria-label" | "children"> {
  icon: IconId;
  /** Required. Becomes the `aria-label` (Req 48.2). */
  label: string;
  iconSize?: IconSize;
}

export function IconButton({ icon, label, iconSize = "md", className, type = "button", ...rest }: IconButtonProps) {
  return (
    <button {...rest} type={type} aria-label={label} className={[styles.button, className].filter(Boolean).join(" ")}>
      <Icon id={icon} size={iconSize} />
    </button>
  );
}
