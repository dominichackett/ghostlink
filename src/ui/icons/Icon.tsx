import type { CSSProperties } from "react";
import {
  CUSTOM_ICONS, ICON_GRID, ICON_LINECAP, ICON_LINEJOIN, ICON_STROKE_WIDTH, LUCIDE_ICONS,
  type CustomIconId, type IconId, type LucideIconId,
} from "./registry";

export type IconSize = "sm" | "md" | "lg" | "xl" | "xxl";

export interface IconProps {
  id: IconId;
  /** Maps to the `--icon-*` tokens. Defaults to `md`. */
  size?: IconSize;
  className?: string;
}

/** Decorative icon. Pair it with visible text or wrap it in `IconButton`, which supplies the label. */
export function Icon({ id, size = "md", className }: IconProps) {
  const style: CSSProperties = { width: `var(--icon-${size})`, height: `var(--icon-${size})` };
  const common = {
    className,
    style,
    "aria-hidden": true as const,
    focusable: false as const,
    stroke: "currentColor",
    strokeWidth: ICON_STROKE_WIDTH,
    strokeLinecap: ICON_LINECAP,
    strokeLinejoin: ICON_LINEJOIN,
  };
  if (Object.prototype.hasOwnProperty.call(LUCIDE_ICONS, id)) {
    const Lucide = LUCIDE_ICONS[id as LucideIconId];
    return (
      <Lucide
        className={className}
        style={style}
        aria-hidden
        strokeWidth={ICON_STROKE_WIDTH}
        strokeLinecap={ICON_LINECAP}
        strokeLinejoin={ICON_LINEJOIN}
        color="currentColor"
      />
    );
  }
  return (
    <svg {...common} viewBox={`0 0 ${ICON_GRID} ${ICON_GRID}`} fill="none" xmlns="http://www.w3.org/2000/svg">
      {CUSTOM_ICONS[id as CustomIconId].map((d, i) => (
        <path key={i} d={d} />
      ))}
    </svg>
  );
}
