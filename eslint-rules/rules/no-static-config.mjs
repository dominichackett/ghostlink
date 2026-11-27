import { normalizePath } from "../util.mjs";

/**
 * Bans importing the Seed File `config/system-config` from any file under src/ other than `src/server/config/config-seed.ts`
 * (ghostlink-admin-maps Req 13.16). Code reads the active configuration from the ConfigProvider (server) or from the config
 * store (Dashboard, Driver App), never from the file the database was seeded from.
 */

/** The only module that may import the Seed File. */
export const SEED_MODULE = "src/server/config/config-seed.ts";

/**
 * TEMPORARY allowlist: files that still import the Seed File until the client configuration consumers move to the runtime
 * config in section 11 of ghostlink-admin-maps/tasks.md. Section 11 migrates each of these files and deletes this list, so
 * the rule then applies to all of src/. Do NOT add a file here. A new file that imports the Seed File must fail lint.
 */
export const TEMPORARY_ALLOWLIST = Object.freeze([
  "src/app/layout.tsx",
  "src/copy/terms.ts",
  "src/dashboard/fleet-state.ts",
  "src/dashboard/panels/MapPanel.tsx",
  "src/dashboard/panels/inventory-model.ts",
  "src/dashboard/panels/tonnage-model.ts",
  "src/dashboard/panels/volume-model.ts",
  "src/ui/styleguide/ComponentSections.tsx",
]);

const SEED_SPECIFIER = /(^|\/)config\/system-config(\.[cm]?[jt]s)?$/;

function isUnderSrc(filename) {
  return /(^|\/)src\//.test(normalizePath(filename));
}

function endsWithPath(filename, rel) {
  const f = normalizePath(filename);
  return f === rel || f.endsWith(`/${rel}`);
}

export function isSeedModule(filename) {
  return endsWithPath(filename, SEED_MODULE);
}

export function isTemporarilyAllowed(filename) {
  return TEMPORARY_ALLOWLIST.some((rel) => endsWithPath(filename, rel));
}

export default {
  meta: {
    type: "problem",
    schema: [],
    messages: {
      seed:
        'Module "{{source}}" is the Seed File, read once to fill an empty database. Read the active configuration from the ConfigProvider (server) or the config store (client). Only src/server/config/config-seed.ts may import it.',
    },
  },
  create(context) {
    const filename = context.filename ?? context.getFilename();
    if (!isUnderSrc(filename) || isSeedModule(filename) || isTemporarilyAllowed(filename)) return {};
    const check = (node, source) => {
      if (typeof source === "string" && SEED_SPECIFIER.test(source)) {
        context.report({ node, messageId: "seed", data: { source } });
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
      ImportExpression(node) {
        if (node.source.type === "Literal") check(node, node.source.value);
      },
      CallExpression(node) {
        if (node.callee.type === "Identifier" && node.callee.name === "require" && node.arguments[0]?.type === "Literal") {
          check(node, node.arguments[0].value);
        }
      },
    };
  },
};
