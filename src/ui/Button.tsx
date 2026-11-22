import type { ButtonHTMLAttributes } from "react";
import { cx } from "./cx";
import styles from "./Button.module.css";

export type ButtonVariant = "primary" | "secondary" | "danger";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
}

/** Text button with three variants (Req 42.6, 49.3). Icon-only controls use `IconButton`. */
export function Button({ variant = "secondary", className, type = "button", ...rest }: ButtonProps) {
  return <button {...rest} type={type} data-variant={variant} className={cx(styles.button, className)} />;
}
