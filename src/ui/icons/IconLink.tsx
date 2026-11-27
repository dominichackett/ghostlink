import type { AnchorHTMLAttributes } from "react";
import { Icon, type IconSize } from "./Icon";
import type { IconId } from "./registry";
import styles from "./IconButton.module.css";

export interface IconLinkProps extends Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "aria-label" | "children"> {
  href: string;
  icon: IconId;
  /** Required. Becomes the `aria-label`, as for `IconButton` (Req 48.2). */
  label: string;
  iconSize?: IconSize;
}

/** A link that looks like an `IconButton`: it navigates, so it is an anchor and not a button. */
export function IconLink({ icon, label, iconSize = "md", className, ...rest }: IconLinkProps) {
  return (
    <a {...rest} aria-label={label} className={[styles.button, className].filter(Boolean).join(" ")}>
      <Icon id={icon} size={iconSize} />
    </a>
  );
}
