/** Bans imports from a shadcn style components/ui/* path (Req 41.3). */
export default {
  meta: {
    type: "problem",
    schema: [],
    messages: {
      shadcn: 'Do not import from "{{source}}". Use the shared components in src/ui/ and the Radix wrappers in src/ui/primitives/.',
    },
  },
  create(context) {
    const check = (node, source) => {
      if (typeof source === "string" && /(^|\/)components\/ui(\/|$)/.test(source)) {
        context.report({ node, messageId: "shadcn", data: { source } });
      }
    };
    return {
      ImportDeclaration(node) {
        check(node, node.source.value);
      },
      ExportAllDeclaration(node) {
        check(node, node.source.value);
      },
      ExportNamedDeclaration(node) {
        if (node.source) check(node, node.source.value);
      },
    };
  },
};
