import { CUSTOM_ICONS, ICON_GRID, ICON_LINECAP, ICON_LINEJOIN, ICON_STROKE_WIDTH, type CustomIconId } from "../icons/registry";
import { MARKER_VIEWBOX, type SiteMarkerView } from "./marker-model";
import styles from "./Markers.module.css";

const GLYPH_SCALE = 0.6;
const GLYPH_OFFSET = (MARKER_VIEWBOX - ICON_GRID * GLYPH_SCALE) / 2;
const TRIANGLE = "14,2 27,25 1,25";
const PIN = "M14 27C14 27 3 17 3 10a11 11 0 0 1 22 0c0 7-11 17-11 17z";
/** Each shape is drawn twice: the casing is the outer ring on imagery and is hidden on Street (Req 19.1). */
const SITE_OUTLINE = {
  triangle: (
    <>
      <polygon className={styles.casing} points={TRIANGLE} data-ring="outer" />
      <polygon className={styles.outline} points={TRIANGLE} data-ring="inner" />
    </>
  ),
  circle: (
    <>
      <circle className={styles.casing} cx="14" cy="14" r="12" data-ring="outer" />
      <circle className={styles.outline} cx="14" cy="14" r="12" data-ring="inner" />
    </>
  ),
  pin: (
    <>
      <path className={styles.casing} d={PIN} data-ring="outer" />
      <path className={styles.outline} d={PIN} data-ring="inner" />
    </>
  ),
} as const;

export interface SiteMarkerProps {
  view: SiteMarkerView;
}

/** Outline-only marker in the accent colour with the site name and, for a pour site, the Ticket ID (Req 47.4). */
export function SiteMarker({ view }: SiteMarkerProps) {
  return (
    <div className={styles.marker} role="img" aria-label={view.text} data-kind={view.kind}>
      <svg
        className={styles.shape}
        viewBox={`0 0 ${MARKER_VIEWBOX} ${MARKER_VIEWBOX}`}
        aria-hidden="true"
        focusable="false"
        data-outline="accent"
        data-site-shape={view.shape}
      >
        {SITE_OUTLINE[view.shape]}
        <g
          className={styles["site-glyph"]}
          transform={`translate(${GLYPH_OFFSET} ${GLYPH_OFFSET - (view.shape === "pin" ? 2 : 0)}) scale(${GLYPH_SCALE})`}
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
