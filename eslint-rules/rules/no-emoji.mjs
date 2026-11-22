import { containsEmoji } from "../util.mjs";

/** Bans emoji in strings, template text and JSX text (Req 42.4). */
export default {
  meta: {
    type: "problem",
    schema: [],
    messages: {
      emoji: "Emoji are not allowed in text. Use an icon from the icon registry.",
    },
  },
  create(context) {
    const check = (node, text) => {
      if (typeof text === "string" && containsEmoji(text)) {
        context.report({ node, messageId: "emoji" });
      }
    };
    return {
      Literal(node) {
        check(node, node.value);
      },
      TemplateElement(node) {
        check(node, node.value.cooked ?? node.value.raw);
      },
      JSXText(node) {
        check(node, node.value);
      },
    };
  },
};
