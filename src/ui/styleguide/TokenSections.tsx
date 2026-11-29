"use client";

import { STYLE_GUIDE_COPY as copy } from "../../copy/styleguide";
import { contrastRatio, resolveToken, scale, themes, type ThemeName } from "../../design/tokens";
import { Icon } from "../icons/Icon";
import { ICON_IDS } from "../icons/registry";
import { Num } from "../Num";
import { VarBox } from "./VarBox";
import styles from "./StyleGuide.module.css";
import overlayDemo from "./OverlayDemo.module.css";

const px = (n: number) => `${n} px`;

/** Colour swatches of one theme with the contrast ratio from `contrastRatio` (Req 44.4, 50.10). */
export function ColourSwatches({ theme }: { theme: ThemeName }) {
  const t = themes[theme];
  const bg = resolveToken(theme, "bg") as string;
  const land = resolveToken(theme, "map-land");
  const colours = Object.entries(t.color).filter((e): e is [string, string] => typeof e[1] === "string");
  const maps = Object.entries(t.map ?? {});

  const ratioText = (value: string, against: string | undefined, key: string): string => {
    // `shadow` is a translucent colour, so a ratio against the background has no meaning.
    if (key === "shadow" || !against) return copy.notShown;
    return `${contrastRatio(value, against).toFixed(2)}:1`;
  };

  return (
    <div className={styles.group}>
      <h3 className={styles.subheading}>{copy.colour}</h3>
      <p className={styles.note}>{copy.ratioNote}</p>
      <ul className={styles.swatches}>
        {colours.map(([key, value]) => (
          <li key={key} className={styles.swatch}>
            <span className={styles.chip} data-token={key} aria-hidden="true" />
            <span className={styles["swatch-text"]}>
              <span className={styles["swatch-name"]}>{`--color-${key}`}</span>
              <span className={styles["swatch-value"]}>{value}</span>
              <span className={styles["swatch-value"]}>{ratioText(value, bg, key)}</span>
            </span>
          </li>
        ))}
      </ul>
      {maps.length > 0 ? (
        <>
          <h3 className={styles.subheading}>{copy.map}</h3>
          <ul className={styles.swatches}>
            {maps.map(([key, value]) => (
              <li key={key} className={styles.swatch}>
                <span className={styles.chip} data-token={key} aria-hidden="true" />
                <span className={styles["swatch-text"]}>
                  <span className={styles["swatch-name"]}>{`--${key}`}</span>
                  <span className={styles["swatch-value"]}>{value}</span>
                  <span className={styles["swatch-value"]}>{ratioText(value, land, key)}</span>
                </span>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </div>
  );
}

/** Type, spacing, radius, elevation and motion tokens. They do not change with the theme. */
export function ScaleTokens() {
  return (
    <div className={styles.columns}>
      <div className={styles.group}>
        <h3 className={styles.subheading}>{copy.typeScale}</h3>
        {Object.entries(scale.type).map(([key, [size, line]]) => (
          <div key={key} className={styles.row}>
            <span className={styles["row-label"]}>{`--text-${key} ${px(size)} / ${px(line)}`}</span>
            <span className={styles["type-sample"]} data-size={key}>
              {copy.typeLead} <Num value="18.5" unit="yd³" />, {copy.typePour} <Num value="6.0" unit="m³" />
            </span>
          </div>
        ))}
        <h3 className={styles.subheading}>{copy.fontFamilies}</h3>
        <div className={styles.row}>
          <span className={styles["row-label"]}>--font-sans</span>
          <span className={styles["type-sample"]} data-size="lg">IBM Plex Sans</span>
        </div>
        <div className={styles.row}>
          <span className={styles["row-label"]}>--font-mono</span>
          <span className={`${styles["type-sample"]} ${styles.mono}`} data-size="lg">IBM Plex Mono</span>
        </div>
        <h3 className={styles.subheading}>{copy.weights}</h3>
        {Object.entries(scale.weight).map(([key, value]) => (
          <div key={key} className={styles.row}>
            <span className={styles["row-label"]}>{`--weight-${key} ${value}`}</span>
            <VarBox as="span" className={`${styles["type-sample"]} ${styles.weighted}`} vars={{ "--demo-weight": `var(--weight-${key})` }}>
              IBM Plex Sans
            </VarBox>
          </div>
        ))}
      </div>

      <div className={styles.group}>
        <h3 className={styles.subheading}>{copy.spacing}</h3>
        {scale.space.map((value, i) => (
          <div key={i} className={styles.row}>
            <span className={styles["row-label"]}>{`--space-${i} ${px(value)}`}</span>
            <VarBox as="span" className={styles["space-bar"]} vars={{ "--demo-width": `var(--space-${i})` }} />
          </div>
        ))}
        <h3 className={styles.subheading}>{copy.radius}</h3>
        {Object.entries(scale.radius).map(([key, value]) => (
          <div key={key} className={styles.row}>
            <span className={styles["row-label"]}>{`--radius-${key} ${px(value)}`}</span>
            <span className={styles["radius-box"]} data-radius={key} />
          </div>
        ))}
        <h3 className={styles.subheading}>{copy.elevation}</h3>
        <p className={styles.note}>{copy.elevationNote}</p>
        {Object.entries(scale.elevation).map(([key, value]) => (
          <div key={key} className={styles.row}>
            <span className={styles["row-label"]}>{`--elevation-${key}`}</span>
            <span className={overlayDemo.box} data-level={key} />
            <span className={styles["swatch-value"]}>{value}</span>
          </div>
        ))}
      </div>

      <div className={styles.group}>
        <h3 className={styles.subheading}>{copy.motion}</h3>
        <p className={styles.note}>{copy.motionNote}</p>
        {Object.entries(scale.motion).map(([key, value]) => (
          <div key={key} className={styles.row}>
            <span className={styles["row-label"]}>{`--motion-${key} ${value} ms`}</span>
            <VarBox
              as="span"
              className={styles["motion-bar"]}
              vars={{ "--demo-width": `calc(var(--space-1) * ${value / 4})` }}
            />
          </div>
        ))}
        <div className={styles.row}>
          <span className={styles["row-label"]}>--ease-standard</span>
          <span className={styles["swatch-value"]}>{scale.easing}</span>
        </div>
        <h3 className={styles.subheading}>{copy.iconSizes}</h3>
        {Object.entries(scale.icon).map(([key, value]) => (
          <div key={key} className={styles.row}>
            <span className={styles["row-label"]}>{`--icon-${key} ${px(value)}`}</span>
            <span className={styles["icon-sample"]}>
              <Icon id={ICON_IDS[0]} size={key as "sm" | "md" | "lg" | "xl" | "xxl"} />
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
