// Local Stylelint plugin "ghostlink": token-only styling rules (Req 41.3, 41.6, 42.1, 42.2, 42.3, 42.6, 42.7, 42.11, 45.13, 50.6, 50.7).
// Raw values are allowed only in src/design/. Node strips the TypeScript types of the shared predicate.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import stylelint from "stylelint";
import { extractTokenNames, isAllowedDeclaration, splitTerms } from "../src/design/style-predicate.ts";

const { createPlugin, utils } = stylelint;
const TOKENS_CSS = fileURLToPath(new URL("../src/design/tokens.css", import.meta.url));

let cachedNames = null;
function tokenNames() {
  cachedNames ??= extractTokenNames(readFileSync(TOKENS_CSS, "utf8"));
  return cachedNames;
}

function filePath(root) {
  return String(root.source?.input.file ?? "").replace(/\\/g, "/");
}
function inDesignDir(root) {
  return /(^|\/)src\/design\//.test(filePath(root));
}
function baseName(root) {
  return filePath(root).split("/").pop() ?? "";
}

/** Overlay component modules, the only place `box-shadow` is allowed (Req 42.7). */
const OVERLAY_MODULE = /(Dialog|Menu|Tooltip|Popover|Sheet|Overlay|Dropdown|Select)[A-Za-z]*\.module\.css$/;

const LAYOUT_PROPERTY =
  /^(width|height|min-width|min-height|max-width|max-height|top|right|bottom|left|inset(-.*)?|flex-basis|grid-template-(columns|rows)|grid-auto-(columns|rows)|line-height|letter-spacing|translate|scroll-(margin|padding)(-.*)?)$/;

const RADIUS_PROPERTY = /^border(-(top|bottom)-(left|right)|-(start|end)-(start|end))?-radius$/;
const RADIUS_TOKEN = /^var\(\s*--radius-[0-3]\s*\)$/i;
const ELEVATION_TOKEN = /^var\(\s*--elevation-[a-z0-9-]+\s*\)$/i;
const FONT_TOKEN = /^var\(\s*--font-(sans|mono)\s*\)$/i;

const prop = (decl) => decl.prop.toLowerCase().replace(/^-(webkit|moz|ms|o)-/, "");

/**
 * Builds a rule. `check(decl, root)` returns an error message or null for each declaration.
 * `exemptDesign` rules skip src/design/ files.
 */
function makeRule(name, check, { exemptDesign = true } = {}) {
  const ruleName = `ghostlink/${name}`;
  const messages = utils.ruleMessages(ruleName, { rejected: (m) => m });
  const rule = (primary) => (root, result) => {
    if (!utils.validateOptions(result, ruleName, { actual: primary, possible: [true] })) return;
    if (exemptDesign && inDesignDir(root)) return;
    root.walkDecls((decl) => {
      const message = check(decl, root);
      if (message) utils.report({ ruleName, result, node: decl, message: messages.rejected(message) });
    });
  };
  rule.ruleName = ruleName;
  rule.messages = messages;
  rule.meta = { fixable: false };
  return createPlugin(ruleName, rule);
}

const rules = [
  // Req 41.3, 41.6, 50.6
  makeRule("token-only", (d) =>
    isAllowedDeclaration(d.prop, d.value, tokenNames())
      ? null
      : `Declaration "${d.prop}: ${d.value}" uses a raw value or an unknown token. Use var(--name) of a token from src/design/tokens.ts.`),

  // Req 42.1
  makeRule("no-gradient", (d) =>
    /gradient\s*\(/i.test(d.value) ? `"${d.prop}" uses a gradient. Use a flat token colour.` : null),

  // Req 42.1
  makeRule("no-background-clip-text", (d) =>
    prop(d) === "background-clip" && /(^|\s)text(\s|$)/i.test(d.value)
      ? "background-clip: text is banned. Use a flat token colour for text."
      : null),

  // Req 42.2
  makeRule("no-backdrop-filter", (d) =>
    prop(d) === "backdrop-filter" ? "backdrop-filter is banned. Use a flat token surface." : null),

  // Req 42.2
  makeRule("no-blur-filter", (d) =>
    prop(d) === "filter" && /blur\s*\(/i.test(d.value) ? "filter: blur() is banned." : null),

  // Req 42.6
  makeRule("radius-tokens", (d, root) => {
    if (!RADIUS_PROPERTY.test(prop(d))) return null;
    const terms = splitTerms(d.value.replace(/!\s*important\s*$/i, "").trim());
    if (terms.length === 0) return `"${d.prop}" is empty.`;
    for (const t of terms) {
      if (/^var\(\s*--radius-lamp\s*\)$/i.test(t)) {
        if (baseName(root) !== "StatusLamp.module.css") return "var(--radius-lamp) is allowed only in StatusLamp.module.css.";
      } else if (!RADIUS_TOKEN.test(t) && t !== "0") {
        return `"${d.prop}" must be var(--radius-0) to var(--radius-3), found "${t}".`;
      }
    }
    return null;
  }),

  // Req 42.7
  makeRule("shadow-tokens", (d, root) => {
    if (prop(d) !== "box-shadow") return null;
    const v = d.value.replace(/!\s*important\s*$/i, "").trim();
    if (/^(none|inherit)$/i.test(v)) return null;
    if (!ELEVATION_TOKEN.test(v)) return "box-shadow must be var(--elevation-*).";
    if (!OVERLAY_MODULE.test(baseName(root))) return "box-shadow is allowed only in overlay component modules. Separate panels with a 1 px rule.";
    return null;
  }),

  // Req 42.11
  makeRule("font-family-tokens", (d) =>
    prop(d) === "font-family" && !FONT_TOKEN.test(d.value.trim())
      ? "font-family must be var(--font-sans) or var(--font-mono)."
      : null),

  // Req 41.3, 50.6
  makeRule("no-raw-layout-units", (d) => {
    if (!LAYOUT_PROPERTY.test(prop(d))) return null;
    return /(^|[^\w.-])(\d*\.)?[1-9]\d*(\.\d+)?(px|rem)\b/i.test(d.value) || /(^|[^\w.-])0?\.\d*[1-9]\d*(px|rem)\b/i.test(d.value)
      ? `"${d.prop}" uses a raw px or rem length. Use a spacing, size or layout token.`
      : null;
  }),

  // Req 45.13
  makeRule("animation-iteration-limit", (d) => {
    const p = prop(d);
    if (p !== "animation" && p !== "animation-iteration-count") return null;
    const terms = splitTerms(d.value);
    const bad = terms.some((t) => /^infinite$/i.test(t) || (/^\d*\.?\d+$/.test(t) && Number(t) > 1));
    return bad ? "Animation iteration count above 1 is banned. Loading placeholders are static." : null;
  }),
];

export default rules;
