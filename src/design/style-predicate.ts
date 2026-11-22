/**
 * Style predicate: decides whether a CSS declaration uses design tokens only (Req 41.3, 41.6, 50.6).
 * Pure and dependency free so the Stylelint plugin, the unit tests and the property tests share it.
 */

/** Keywords a governed value may use besides `var(--token)` (Req 41.3). */
export const ALLOWED_KEYWORDS: readonly string[] = ["0", "none", "auto", "inherit", "currentcolor", "transparent"];

/** Structural keywords that carry no visual value: border and outline line styles. */
const LINE_STYLES: readonly string[] = ["solid", "dashed", "dotted", "double", "hidden"];

/** Property names that a `transition` may list (Req 45.13). */
const TRANSITION_PROPERTIES: readonly string[] = [
  "opacity", "background-color", "border-color", "color", "transform", "outline-color",
];

const GOVERNED_PATTERNS: readonly RegExp[] = [
  /^(color|fill|stroke|caret-color|accent-color|text-decoration-color|column-rule-color)$/,
  /^background(-color|-image)?$/,
  /^border(-(top|right|bottom|left|block|inline)(-(start|end))?)?(-(width|color|style))?$/,
  /^border-((top|bottom)-(left|right)|(start|end)-(start|end))-radius$/,
  /^border-radius$/,
  /^outline(-(color|width|style|offset))?$/,
  /^font-(size|family)$/,
  /^(margin|padding)(-(top|right|bottom|left|block|inline)(-(start|end))?)?$/,
  /^(gap|row-gap|column-gap)$/,
  /^(box-shadow|text-shadow|filter|backdrop-filter)$/,
  /^transition(-(property|duration|delay|timing-function))?$/,
];

/** Lower-cases a property name and strips a vendor prefix. */
function normalizeProperty(property: string): string {
  return property.trim().toLowerCase().replace(/^-(webkit|moz|ms|o)-/, "");
}

/** True when the property is one the token-only rule governs. */
export function isGovernedProperty(property: string): boolean {
  const p = normalizeProperty(property);
  if (p.startsWith("--")) return false;
  return GOVERNED_PATTERNS.some((re) => re.test(p));
}

/** Splits a value on top-level whitespace and commas. Parentheses and quotes group. */
export function splitTerms(value: string): string[] {
  const terms: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let current = "";
  for (const ch of value) {
    if (quote) {
      current += ch;
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; current += ch; continue; }
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (depth === 0 && (/\s/.test(ch) || ch === ",")) {
      if (current) terms.push(current);
      current = "";
      continue;
    }
    current += ch;
  }
  if (current) terms.push(current);
  return terms;
}

function toNameSet(tokenNames: Iterable<string>): Set<string> {
  const set = new Set<string>();
  for (const name of tokenNames) set.add(name.startsWith("--") ? name : `--${name}`);
  return set;
}

/** Matches `var(--name)` exactly. A fallback is a second value and is rejected. */
const VAR_TERM = /^var\(\s*(--[A-Za-z0-9_-]+)\s*\)$/i;

function isAllowedTerm(term: string, names: Set<string>, transition: boolean): boolean {
  const lower = term.toLowerCase();
  const v = VAR_TERM.exec(term);
  if (v) return names.has(v[1]);
  if (ALLOWED_KEYWORDS.includes(lower)) return true;
  if (LINE_STYLES.includes(lower)) return true;
  if (transition && TRANSITION_PROPERTIES.includes(lower)) return true;
  if (lower.startsWith("calc(") && lower.endsWith(")")) return isAllowedCalc(term.slice(5, -1), names);
  return false;
}

/** `calc()` is allowed when it combines token variables and unitless numbers only. */
function isAllowedCalc(inner: string, names: Set<string>): boolean {
  const terms = splitTerms(inner.replace(/([*/])/g, " $1 "));
  if (terms.length === 0) return false;
  return terms.every((t) => {
    if (t === "*" || t === "/" || t === "+" || t === "-") return true;
    if (/^-?\d*\.?\d+$/.test(t)) return true;
    const v = VAR_TERM.exec(t);
    if (v) return names.has(v[1]);
    if (t.toLowerCase().startsWith("calc(") && t.endsWith(")")) return isAllowedCalc(t.slice(5, -1), names);
    if (t.startsWith("(") && t.endsWith(")")) return isAllowedCalc(t.slice(1, -1), names);
    return false;
  });
}

/**
 * True if and only if the declaration is allowed. A property outside the governed set is always allowed.
 * A governed property is allowed when every value in it is `var(--name)` of an existing token,
 * one of `0`, `none`, `auto`, `inherit`, `currentColor`, `transparent`, a line style, or (in `transition`)
 * an animatable property name. Raw hex, `rgb()`, `hsl()`, raw `px` or `rem`, gradients, blur filters
 * and unknown `var()` names are rejected.
 */
export function isAllowedDeclaration(property: string, value: string, tokenNames: Iterable<string>): boolean {
  if (!isGovernedProperty(property)) return true;
  const cleaned = value.replace(/!\s*important\s*$/i, "").trim();
  if (cleaned === "") return false;
  const names = toNameSet(tokenNames);
  const transition = normalizeProperty(property).startsWith("transition");
  const terms = splitTerms(cleaned);
  return terms.length > 0 && terms.every((t) => isAllowedTerm(t, names, transition));
}

/** Extracts the custom property names a stylesheet such as `tokens.css` declares. */
export function extractTokenNames(css: string): Set<string> {
  const names = new Set<string>();
  const re = /(--[A-Za-z0-9_-]+)\s*:/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(css)) !== null) names.add(m[1]);
  return names;
}
