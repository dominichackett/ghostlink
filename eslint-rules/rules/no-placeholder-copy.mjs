import { isCopyFile, staticString } from "../util.mjs";

const BANNED = [
  /\blorem\b/i,
  /\bipsum\b/i,
  /\bplaceholder\b/i,
  /\bjohn\s+doe\b/i,
  /\bexample\.com\b/i,
  /\bsample\b/i,
  /\bwelcome\b/i,
  /\bhello\b/i,
  /\bget\s+started\b/i,
  /(^|\s)hi,/i,
];

function findBanned(text) {
  for (const pattern of BANNED) {
    const match = pattern.exec(text);
    if (match) return match[0].trim();
  }
  return null;
}

/**
 * Bans placeholder and greeting copy in user-facing text (Req 42.5, 42.8).
 * User-facing means JSX text, JSX attribute values, and every string in src/copy/.
 */
export default {
  meta: {
    type: "problem",
    schema: [],
    messages: {
      banned: 'The text "{{word}}" is placeholder or greeting copy. Write real copy from src/copy/terms.ts.',
      attribute: "The placeholder attribute is not allowed. Use a visible label.",
    },
  },
  create(context) {
    const copyFile = isCopyFile(context.filename ?? context.getFilename());
    const check = (node, text) => {
      if (typeof text !== "string") return;
      const word = findBanned(text);
      if (word) context.report({ node, messageId: "banned", data: { word } });
    };
    const handlers = {
      JSXText(node) {
        check(node, node.value);
      },
      JSXAttribute(node) {
        if (node.name.type === "JSXIdentifier" && node.name.name === "placeholder") {
          context.report({ node, messageId: "attribute" });
          return;
        }
        if (node.value) {
          const text =
            node.value.type === "JSXExpressionContainer" ? staticString(node.value.expression) : staticString(node.value);
          check(node, text);
        }
      },
      JSXExpressionContainer(node) {
        if (node.parent.type !== "JSXAttribute") check(node, staticString(node.expression));
      },
    };
    if (copyFile) {
      handlers.Literal = (node) => {
        if (node.parent.type !== "JSXAttribute") check(node, node.value);
      };
      handlers.TemplateElement = (node) => check(node, node.value.cooked ?? node.value.raw);
    }
    return handlers;
  },
};
