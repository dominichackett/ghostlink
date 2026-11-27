/**
 * Marker label collision handling for the Dashboard map (task 20.2, Req 47.3, 47.4, 49.4).
 * Pure geometry in screen pixels, no DOM. Labels are placed greedily in priority order. Each label tries the
 * natural position under its marker, then above, to the right and to the left. A label that overlaps an already
 * placed label or any marker shape in every position is hidden. The marker keeps its accessible name, so a hidden
 * label loses no information: the fleet table lists every truck.
 */

import { scale } from "../../design/tokens";

export type LabelSide = "below" | "above" | "right" | "left";
export const LABEL_SIDES: readonly LabelSide[] = ["below", "above", "right", "left"];

export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface LabelItem {
  key: string;
  /** Centre of the marker shape on screen. */
  x: number;
  y: number;
  /** Half of the marker shape box. */
  half: number;
  /** Size of the label block, widest line by number of lines. */
  width: number;
  height: number;
  /** Lower places first and keeps its label when two collide. */
  priority: number;
  /** A label that must stay visible: when every side hits a marker shape it is placed over the shapes, never over a label. */
  essential?: boolean;
}

export interface LabelLayoutOptions {
  /** Space between a marker shape and a label placed beside it. */
  gap: number;
  /** Space above the shape for the heading tick, kept free when the label goes above. */
  tick: number;
  /** Clear space kept around every label. */
  pad: number;
  /** Screen area of the map. A label that leaves it is not placed there. */
  bounds?: Rect;
  /** Screen areas covered by map controls and the attribution. No label is placed over them. */
  blocked?: readonly Rect[];
}

export const DEFAULT_LABEL_LAYOUT: LabelLayoutOptions = { gap: 2, tick: 8, pad: 2 };

/** Padding of the opaque plate behind a marker label on imagery, on each side (Req 19.3). It is `--space-2`. */
export const LABEL_PLATE_PADDING = scale.space[2];

/**
 * Size of a label block that sits on a plate: the text size plus the plate padding on every side, so the layout
 * avoids overlap between the plates and not only between the text blocks (Req 19.5). With `onPlate` false the size is unchanged.
 */
export function plateSize(size: { width: number; height: number }, onPlate: boolean): { width: number; height: number } {
  if (!onPlate) return size;
  return { width: size.width + 2 * LABEL_PLATE_PADDING, height: size.height + 2 * LABEL_PLATE_PADDING };
}

export function overlaps(a: Rect, b: Rect): boolean {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
}

export function markerRect(i: Pick<LabelItem, "x" | "y" | "half">): Rect {
  return { left: i.x - i.half, top: i.y - i.half, right: i.x + i.half, bottom: i.y + i.half };
}

/** Screen rectangle of the label of `i` at `side`, without padding. */
export function labelRect(i: LabelItem, side: LabelSide, o: LabelLayoutOptions = DEFAULT_LABEL_LAYOUT): Rect {
  switch (side) {
    case "below":
      return { left: i.x - i.width / 2, top: i.y + i.half, right: i.x + i.width / 2, bottom: i.y + i.half + i.height };
    case "above":
      return { left: i.x - i.width / 2, top: i.y - i.half - o.tick - i.height, right: i.x + i.width / 2, bottom: i.y - i.half - o.tick };
    case "right":
      return { left: i.x + i.half + o.gap, top: i.y - i.height / 2, right: i.x + i.half + o.gap + i.width, bottom: i.y + i.height / 2 };
    case "left":
      return { left: i.x - i.half - o.gap - i.width, top: i.y - i.height / 2, right: i.x - i.half - o.gap, bottom: i.y + i.height / 2 };
  }
}

const grow = (r: Rect, by: number): Rect => ({ left: r.left - by, top: r.top - by, right: r.right + by, bottom: r.bottom + by });

/**
 * Chooses a side for every label, or null to hide it. The result is deterministic: items are ordered by priority,
 * then by key, whatever the order of `items`.
 */
export function layoutLabels(
  items: readonly LabelItem[],
  options: LabelLayoutOptions = DEFAULT_LABEL_LAYOUT,
): Map<string, LabelSide | null> {
  const out = new Map<string, LabelSide | null>();
  const shapes = items.map((i) => ({ key: i.key, rect: markerRect(i) }));
  const placed: Rect[] = [];
  const order = [...items].sort((a, b) => a.priority - b.priority || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  for (const item of order) {
    let chosen: LabelSide | null = null;
    // Second pass only for an essential label: the shapes may then lie under it.
    for (const ignoreShapes of item.essential ? [false, true] : [false]) {
      for (const side of LABEL_SIDES) {
        const rect = grow(labelRect(item, side, options), options.pad);
        const b = options.bounds;
        if (b && (rect.left < b.left || rect.top < b.top || rect.right > b.right || rect.bottom > b.bottom)) continue;
        if (options.blocked?.some((r) => overlaps(rect, r))) continue;
        if (placed.some((p) => overlaps(rect, p))) continue;
        if (!ignoreShapes && shapes.some((s) => s.key !== item.key && overlaps(rect, s.rect))) continue;
        chosen = side;
        placed.push(rect);
        break;
      }
      if (chosen) break;
    }
    out.set(item.key, chosen);
  }
  return out;
}
