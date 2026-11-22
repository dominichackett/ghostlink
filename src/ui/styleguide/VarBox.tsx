"use client";

import type { ElementType, ReactNode } from "react";

export interface VarBoxProps {
  /** CSS custom properties to set, for example `{ "--demo-width": "var(--space-5)" }`. */
  vars: Record<string, string>;
  as?: ElementType;
  className?: string;
  children?: ReactNode;
}

/**
 * Element whose custom properties are set from a ref, because inline `style` is not allowed (Req 41.3).
 * The Style Guide uses it to show a token value without a CSS rule per token.
 */
export function VarBox({ vars, as: Tag = "div", className, children }: VarBoxProps) {
  return (
    <Tag
      className={className}
      ref={(el: HTMLElement | null) => {
        if (!el) return;
        for (const [k, v] of Object.entries(vars)) el.style.setProperty(k, v);
      }}
    >
      {children}
    </Tag>
  );
}
