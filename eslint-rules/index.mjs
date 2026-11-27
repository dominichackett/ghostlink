import iconRegistryOnly from "./rules/icon-registry-only.mjs";
import noEmoji from "./rules/no-emoji.mjs";
import noPlaceholderCopy from "./rules/no-placeholder-copy.mjs";
import noRawVisuals from "./rules/no-raw-visuals.mjs";
import noShadcnImports from "./rules/no-shadcn-imports.mjs";
import noStaticConfig from "./rules/no-static-config.mjs";

/** Local ESLint plugin "ghostlink" for the UI quality gates (Req 50.6, 50.7). */
export default {
  meta: { name: "eslint-plugin-ghostlink" },
  rules: {
    "no-raw-visuals": noRawVisuals,
    "no-emoji": noEmoji,
    "no-placeholder-copy": noPlaceholderCopy,
    "icon-registry-only": iconRegistryOnly,
    "no-shadcn-imports": noShadcnImports,
    "no-static-config": noStaticConfig,
  },
};
