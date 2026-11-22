import { isDesignFile } from "../util.mjs";

const HEX_COLOUR = /(?<![\w&])#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})(?![\w-])/i;
const COLOUR_FUNCTION = /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\s*\(/i;
const GRADIENT = /gradient\s*\(/i;
const RAW_LENGTH = /(?:^|[\s,(])-?\d*\.?\d+(?:px|rem|em)\b/i;

/** Style properties whose value must come from a token (Req 41.3, 42.1, 42.3, 42.7, 42.11). */
const SIZE_KEYS = new Set(["fontSize", "borderRadius", "boxShadow", "textShadow", "filter", "backdropFilter"]);
const FONT_FAMILY_KEYS = new Set(["fontFamily"]);

function keyName(property) {
  if (property.computed) return null;
  if (property.key.type === "Identifier") return property.key.name;
  if (property.key.type === "Literal") return String(property.key.value);
  return null;
}

function rawProblem(text) {
  if (GRADIENT.test(text)) return "gradient";
  if (HEX_COLOUR.test(text) || COLOUR_FUNCTION.test(text)) return "colour";
  return null;
}

/**
 * Bans hard-coded colours, gradients, font sizes, radii, shadows, inline style
 * and fontFamily values outside src/design/ (Req 41.3, 42.1, 42.3, 42.11, 50.6).
 */
export default {
  meta: {
    type: "problem",
    schema: [],
    messages: {
      inlineStyle: "Inline style is not allowed. Use a CSS Module that reads var(--...) tokens.",
      fontFamily: "Do not set fontFamily in code. Use var(--font-sans) or var(--font-mono) from a CSS Module.",
      colour: "Raw colour value. Use a design token (var(--...)).",
      gradient: "Gradients are not allowed.",
      rawSize: "Raw {{key}} value. Use a design token (var(--...)).",
    },
  },
  create(context) {
    if (isDesignFile(context.filename ?? context.getFilename())) return {};
    const checkText = (node, text) => {
      const problem = rawProblem(text);
      if (problem) context.report({ node, messageId: problem });
    };
    return {
      JSXAttribute(node) {
        if (node.name.type === "JSXIdentifier" && node.name.name === "style") {
          context.report({ node, messageId: "inlineStyle" });
        }
      },
      Property(node) {
        const key = keyName(node);
        if (!key) return;
        if (FONT_FAMILY_KEYS.has(key)) {
          context.report({ node, messageId: "fontFamily" });
          return;
        }
        if (!SIZE_KEYS.has(key)) return;
        const value = node.value;
        if (value.type === "Literal" && typeof value.value === "number" && value.value !== 0) {
          context.report({ node, messageId: "rawSize", data: { key } });
        } else if (value.type === "Literal" && typeof value.value === "string" && RAW_LENGTH.test(value.value)) {
          context.report({ node, messageId: "rawSize", data: { key } });
        }
      },
      Literal(node) {
        if (typeof node.value === "string") checkText(node, node.value);
      },
      TemplateElement(node) {
        checkText(node, node.value.cooked ?? node.value.raw);
      },
    };
  },
};
