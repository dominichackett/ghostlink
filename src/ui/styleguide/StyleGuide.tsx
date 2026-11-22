"use client";

import { STYLE_GUIDE_COPY as copy, THEME_HEADINGS } from "../../copy/styleguide";
import { THEME_NAMES } from "../../design/tokens";
import { ComponentSections } from "./ComponentSections";
import { ColourSwatches, ScaleTokens } from "./TokenSections";
import styles from "./StyleGuide.module.css";

/**
 * Every Design Token and custom component in each theme and state (Req 50.10).
 * Each theme sits in its own `data-theme` wrapper, so one screenshot covers all of them.
 */
export function StyleGuide() {
  return (
    <main className={styles.page}>
      <header>
        <h1 className={styles.title}>{copy.title}</h1>
        <p className={styles.intro}>{copy.intro}</p>
      </header>
      <section className={styles.section} aria-labelledby="sg-tokens">
        <h2 id="sg-tokens" className={styles.heading}>{copy.tokens}</h2>
        <ScaleTokens />
      </section>
      {THEME_NAMES.map((theme) => (
        <section key={theme} className={styles.section} data-theme={theme} aria-labelledby={`sg-${theme}`}>
          <h2 id={`sg-${theme}`} className={styles.heading}>{THEME_HEADINGS[theme]}</h2>
          <ColourSwatches theme={theme} />
          <ComponentSections theme={theme} />
        </section>
      ))}
    </main>
  );
}
