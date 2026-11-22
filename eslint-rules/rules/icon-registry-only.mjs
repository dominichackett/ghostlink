import { isIconRegistryFile } from "../util.mjs";

const ICON_PACKAGES = [/^lucide-react(\/|$)/, /^lucide(\/|$)/, /^react-icons(\/|$)/, /^@radix-ui\/react-icons$/, /^@heroicons\//, /^@tabler\/icons/, /^@phosphor-icons\//];

/** Bans icon library imports outside src/ui/icons (Req 42.9). */
export default {
  meta: {
    type: "problem",
    schema: [],
    messages: {
      icon: 'Import icons from src/ui/icons/registry.ts, not from "{{source}}".',
    },
  },
  create(context) {
    if (isIconRegistryFile(context.filename ?? context.getFilename())) return {};
    const check = (node, source) => {
      if (typeof source === "string" && ICON_PACKAGES.some((p) => p.test(source))) {
        context.report({ node, messageId: "icon", data: { source } });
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
