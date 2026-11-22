/**
 * Driver App height budget (Req 45.1, 45.2, 45.8). Computed from the size tokens so a change to a
 * token that breaks the 360x640 or 640x360 fit is caught by Property 61.
 */
import { scale } from "./tokens";

export type DriverViewport = "portrait" | "landscape";

export const DRIVER_VIEWPORTS: Record<DriverViewport, { width: number; height: number }> = {
  portrait: { width: 360, height: 640 },
  landscape: { width: 640, height: 360 },
};

export const MIN_STATUS_BUTTON_COUNT = 1;
export const MAX_STATUS_BUTTON_COUNT = 7;

/** Fixed block heights in CSS px. Blocks that hold targets use the target tokens. */
const HEADER = scale.size.target;
const STATUS_BLOCK = scale.size.statusButton;
const INDICATOR_STRIP = scale.size.target;
const TICKET_CARD = scale.size.statusButton;
/** Landscape summary column: the TX and GPS row is 32 px high. */
const INDICATOR_ROW = scale.size.rowMax;
const BEACON_ROW = scale.size.target;

export interface DriverHeightBudget {
  viewport: { width: number; height: number };
  buttonCount: number;
  /** Rows of the two-column status button grid. The last button spans two columns when the count is odd and above 1. */
  gridRows: number;
  gridHeight: number;
  /** Height of the content column (portrait: whole stack, landscape: the taller of summary and grid). */
  contentHeight: number;
  /** Content plus the padding above and below. */
  total: number;
  remaining: number;
  fits: boolean;
  minStatusButtonSize: { width: number; height: number };
  minTargetSize: number;
  minGap: number;
}

function gridHeightOf(rows: number): number {
  return rows * scale.size.statusButton + Math.max(0, rows - 1) * scale.size.gap;
}

/**
 * Portrait (design.md): 12 + 48 + 12 + 64 + 12 + 48 + 12 + 64 + 12 + grid + 12 (588 px for 7 buttons).
 * Landscape: summary column 48 + 12 + 64 + 12 + 32 + 12 + 48 + 12 + 64 = 304 px next to the grid.
 */
export function driverHeightBudget(buttonCount: number, viewport: DriverViewport): DriverHeightBudget {
  if (!Number.isInteger(buttonCount) || buttonCount < MIN_STATUS_BUTTON_COUNT || buttonCount > MAX_STATUS_BUTTON_COUNT) {
    throw new RangeError(`buttonCount ${buttonCount} is outside ${MIN_STATUS_BUTTON_COUNT} to ${MAX_STATUS_BUTTON_COUNT}.`);
  }
  const gap = scale.size.gap;
  const pad = scale.size.gap;
  const gridRows = Math.ceil(buttonCount / 2);
  const gridHeight = gridHeightOf(gridRows);
  const size = DRIVER_VIEWPORTS[viewport];

  let contentHeight: number;
  if (viewport === "portrait") {
    contentHeight = HEADER + gap + STATUS_BLOCK + gap + INDICATOR_STRIP + gap + TICKET_CARD + gap + gridHeight;
  } else {
    const summary = HEADER + gap + STATUS_BLOCK + gap + INDICATOR_ROW + gap + BEACON_ROW + gap + TICKET_CARD;
    contentHeight = Math.max(summary, gridHeight);
  }
  const total = contentHeight + 2 * pad;
  return {
    viewport: size,
    buttonCount,
    gridRows,
    gridHeight,
    contentHeight,
    total,
    remaining: size.height - total,
    fits: total <= size.height,
    minStatusButtonSize: { width: scale.size.statusButton, height: scale.size.statusButton },
    minTargetSize: scale.size.target,
    minGap: gap,
  };
}
