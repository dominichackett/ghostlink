/**
 * Driver App height budget (Req 45.1, 45.2, 45.8). Computed from the size tokens so a change to a
 * token that breaks the 360x640 or 640x360 fit is caught by Property 61.
 */
import { scale } from "./tokens";

export type DriverViewport = "portrait" | "landscape";

/** Viewport sizes of the Dashboard that the ticket dialog must fit (ghostlink-admin-maps Req 22.2, 22.3). */
export const TICKET_FORM_VIEWPORTS = { compact: { width: 1366, height: 768 }, wide: { width: 1920, height: 1080 } } as const;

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

/** Lines of text a validation message of the ticket form needs in a half-width column. */
const ERROR_LINES = 2;

export interface TicketFormBudget {
  viewport: { width: number; height: number };
  /** Width of the dialog: the map-size token, or the viewport less the overlay margin. */
  dialogWidth: number;
  /** Tallest the dialog may be: the viewport less the overlay margin above and below. */
  maxHeight: number;
  /** Height of the left column: six rows of fields and the gaps between them. */
  fieldsHeight: number;
  /** Height the right column needs with the Pin Picker at its minimum size. */
  pickerColumnMinHeight: number;
  /** Height of the form body, the taller of the two columns. */
  bodyHeight: number;
  /** Header, description, body, actions, the gaps between them and the padding. */
  dialogHeight: number;
  remaining: number;
  /** True when the dialog fits with no scroll inside it (Req 22.2). */
  fits: boolean;
  /** Height a validation message adds to its field: the gap and `errorLines` lines of message text. */
  errorHeight: number;
  /** Dialog height while one field shows a validation message. */
  dialogHeightWithError: number;
  /** True when the dialog still fits with one validation message shown (Req 22.2). */
  fitsWithError: boolean;
  /** Size of the map frame: the right column's width, and the height the left column leaves it. */
  pickerSize: { width: number; height: number };
  /** True when the map frame is at least the picker minimum (Req 22.3). */
  pickerFits: boolean;
}

/**
 * Height budget of the ticket dialog with the Pin Picker, computed from the size, space and type tokens. The dialog is
 * `--size-dialog-map-width` wide with the form in two equal columns. Each field is its label, the 4 px gap and a 48 px
 * control, and the Ticket ID and Batch time fields add a one-line hint. The fields are 6 rows and the right column is the
 * Site select, the Map Type Control row, the map and the readout row. A hint that wraps adds a line to its row, and
 * the e2e test compares this budget with the measured dialog. Req 22.2, 22.3.
 */
export function ticketFormBudget(viewport: { width: number; height: number }): TicketFormBudget {
  const { space, size, type, border } = scale;
  const pad = space[5];
  const gap = space[4];
  /** Row gap of the field grid (`.grid` in TicketForm.module.css), tighter than `gap` so the dialog fits 768 px. */
  const rowGap = space[2];
  const columnGap = space[6];
  const margin = space[6];
  const innerGap = space[3];
  const dialogWidth = Math.min(size.dialogMapWidth, viewport.width - margin);
  const maxHeight = viewport.height - 2 * margin;

  const line = type.sm[1];
  const fieldGap = space[2];
  const control = size.target;
  const field = line + fieldGap + control;
  const withHint = field + fieldGap + line;
  // The Batch time hint is longer than its half-width column, so it wraps to two lines.
  const withWrappedHint = withHint + line;
  // Ticket ID | Call sign, Customer | Job site, Latitude | Longitude, Mix design | Volume, Batch time | Plant, Notes.
  const rows = [withHint, field, field, field, withWrappedHint, field];
  const fieldsHeight = rows.reduce((a, b) => a + b, 0) + (rows.length - 1) * rowGap;

  // The Map Type Control: its 32 px items, the 2 px padding of the group and its 1 px border.
  const mapTypeRow = size.rowMax + 2 * space[1] + 2 * border[1];
  const readoutRow = size.target;
  const pickerColumnMinHeight = field + gap + mapTypeRow + innerGap + size.pickerMinHeight + innerGap + readoutRow;
  const bodyHeight = Math.max(fieldsHeight, pickerColumnMinHeight);

  const header = Math.max(type.xl[1], size.target);
  const description = type.md[1];
  const actions = size.target;
  // The dialog surface has a 1 px border on each side.
  // The dialog and the form both space their parts by `--space-3` (`.content[data-size="map"]` and `.form`).
  const dialogGap = space[3];
  const dialogHeight = 2 * border[1] + 2 * pad + header + dialogGap + description + dialogGap + bodyHeight + dialogGap + actions;

  // One validation message sits under one field. A message such as "Site latitude is outside -90 to 90. Enter a latitude
  // in degrees." wraps to two lines of `type.sm` in a half-width field, with the field gap above it. A longer message
  // or a form-level message makes the columns scroll while the actions stay in view (Req 22.4).
  const errorHeight = fieldGap + ERROR_LINES * line;
  const bodyHeightWithError = Math.max(fieldsHeight + errorHeight, pickerColumnMinHeight);
  const dialogHeightWithError = dialogHeight - bodyHeight + bodyHeightWithError;

  const columnWidth = (dialogWidth - 2 * pad - columnGap) / 2;
  const pickerSize = {
    width: columnWidth,
    height: bodyHeight - field - gap - mapTypeRow - innerGap - innerGap - readoutRow,
  };
  return {
    viewport,
    dialogWidth,
    maxHeight,
    fieldsHeight,
    pickerColumnMinHeight,
    bodyHeight,
    dialogHeight,
    remaining: maxHeight - dialogHeight,
    fits: dialogHeight <= maxHeight,
    errorHeight,
    dialogHeightWithError,
    fitsWithError: dialogHeightWithError <= maxHeight,
    pickerSize,
    pickerFits: pickerSize.width >= size.pickerMinWidth && pickerSize.height >= size.pickerMinHeight,
  };
}
