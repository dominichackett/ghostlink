import { CUSTOM_ICONS, ICON_GRID, ICON_LINECAP, ICON_LINEJOIN, ICON_STROKE_WIDTH, type CustomIconId } from "../icons/registry";
import { MARKER_VIEWBOX, SHAPE_POINTS, type TruckMarkerView } from "./marker-model";
import styles from "./Markers.module.css";

/** Glyph box inside the 28-unit marker, as a share of the 24-unit icon grid. */
const GLYPH_SCALE = 0.6;
const GLYPH_OFFSET = (MARKER_VIEWBOX - ICON_GRID * GLYPH_SCALE) / 2;
const HEADING_TICK = { y1: -1, y2: -5 } as const;
const DASH = "4 3";

export interface TruckMarkerProps {
  view: TruckMarkerView;
}

/**
 * 28 px shape filled with the load status colour, 2 px outline, glyph, heading tick and Call Sign label.
 * The NO CONTACT variant uses the surface fill, a dashed critical outline and the signal-off glyph (Req 47.3, 47.5).
 * Colours come from the `data-fill` and `data-outline` attributes read by `Markers.module.css`.
 */
export function TruckMarker({ view }: TruckMarkerProps) {
  const dashed = view.outline === "dashed";
  return (
    <div className={styles.marker} role="img" aria-label={view.text} data-variant={dashed ? "no-contact" : "normal"}>
      <svg
        className={styles.shape}
        viewBox={`0 0 ${MARKER_VIEWBOX} ${MARKER_VIEWBOX}`}
        aria-hidden="true"
        focusable="false"
        data-fill={view.fillToken}
        data-outline={view.outlineToken}
        data-shape={view.shape}
      >
        {view.headingDeg !== null ? (
          <line
            className={styles.tick}
            x1={MARKER_VIEWBOX / 2} x2={MARKER_VIEWBOX / 2} y1={HEADING_TICK.y1} y2={HEADING_TICK.y2}
            transform={`rotate(${view.headingDeg} ${MARKER_VIEWBOX / 2} ${MARKER_VIEWBOX / 2})`}
            data-testid="heading-tick"
          />
        ) : null}
        <polygon className={styles.casing} points={SHAPE_POINTS[view.shape]} data-ring="outer" />
        <polygon className={styles.outline} data-ring="inner" points={SHAPE_POINTS[view.shape]} strokeDasharray={dashed ? DASH : undefined} />
        <g
          className={styles.glyph}
          transform={`translate(${GLYPH_OFFSET} ${GLYPH_OFFSET}) scale(${GLYPH_SCALE})`}
          strokeWidth={ICON_STROKE_WIDTH}
          strokeLinecap={ICON_LINECAP}
          strokeLinejoin={ICON_LINEJOIN}
          data-glyph={view.glyphId}
        >
          {CUSTOM_ICONS[view.glyphId as CustomIconId].map((d, i) => (
            <path key={i} d={d} />
          ))}
        </g>
      </svg>
      <span className={styles.labels}>
        <span className={styles.label}>{view.label}</span>
        {view.secondLine ? <span className={styles.label} data-line="second">{view.secondLine}</span> : null}
      </span>
    </div>
  );
}
