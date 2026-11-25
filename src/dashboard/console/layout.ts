// Console layout model: profile selection, panel placement and reading order (Req 46.1, 46.2, 49.1, 49.7).
// Pure data and functions with no browser dependency, so Node tests cover them. The column widths, row splits and
// gaps are CSS variables from `src/design/tokens.ts`; this module only decides which profile applies.
import type { PanelId } from "../../copy/panel-states";
import { layout } from "../../design/tokens";

export type LayoutProfile = "wide" | "compact" | "stacked";

/** Viewport width at which the wide profile starts (1600 px and wider). */
export const WIDE_MIN_WIDTH = layout.breakpoint;
/** Below this width the panels stack in one column for 400% zoom reflow (WCAG 1.4.10, Req 49.7). */
export const STACK_BELOW_WIDTH = layout.stackBelow;

/** `wide` from 1600 px, `compact` from 800 px, `stacked` below 800 px. */
export function layoutProfileFor(widthPx: number): LayoutProfile {
  if (widthPx < STACK_BELOW_WIDTH) return "stacked";
  return widthPx >= WIDE_MIN_WIDTH ? "wide" : "compact";
}

export type InventoryVolumesMode = "split" | "tabs";

/** Inventory and volumes sit side by side in the wide profile and as tabs in the compact profile (Req 46.2). */
export function inventoryVolumesMode(profile: LayoutProfile): InventoryVolumesMode {
  return profile === "compact" ? "tabs" : "split";
}

export type ShellRow = "header" | "strip" | "grid" | "footer";

/**
 * Rows of the console shell from top to bottom. The microphone error strip sits directly under the header and exists
 * only while the error is active (Req 2.6). The grid takes the rest of the viewport, so the page never scrolls with
 * the strip showing (Req 46.1).
 */
export function shellRows(micErrorShown: boolean): readonly ShellRow[] {
  return micErrorShown ? ["header", "strip", "grid", "footer"] : ["header", "grid", "footer"];
}

export type ConsoleColumn = "a" | "b" | "c";
export type ConsoleRow = "top" | "bottom";

/** Where each panel sits in the grid, as in the wireframes of design.md "Dispatch Dashboard layout". */
export const PANEL_PLACEMENT: Readonly<Record<PanelId, { column: ConsoleColumn; row: ConsoleRow }>> = {
  map: { column: "a", row: "top" },
  fleet: { column: "b", row: "top" },
  alerts: { column: "c", row: "top" },
  inventory: { column: "a", row: "bottom" },
  volumes: { column: "a", row: "bottom" },
  tickets: { column: "b", row: "bottom" },
  logs: { column: "c", row: "bottom" },
};

/**
 * Tab order of the main regions: header, alerts, fleet, tickets, map, inventory (with volumes), logs (Req 49.2).
 * The DOM follows this order. The grid places each cell visually, so it does not depend on the DOM order.
 */
export const READING_ORDER = ["header", "alerts", "fleet", "tickets", "map", "inventory", "logs"] as const;
export type ReadingOrderEntry = (typeof READING_ORDER)[number];

/** Tabs of the logs panel, in display order (Req 46.2). */
export const LOG_TABS = ["FRAMES", "BILLING", "TONNAGE", "RETURNED", "HYDRATION"] as const;
export type LogTab = (typeof LOG_TABS)[number];
export const DEFAULT_LOG_TAB: LogTab = "FRAMES";

/** Element ids that the skip links point to. */
export const SKIP_TARGETS = { alerts: "console-alerts", fleet: "console-fleet" } as const;
