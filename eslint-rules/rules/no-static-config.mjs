import { normalizePath } from "../util.mjs";

/**
 * Bans importing the Seed File `config/system-config` from any file under src/ other than `src/server/config/config-seed.ts`
 * (ghostlink-admin-maps Req 13.16). Code reads the active configuration from the ConfigProvider (server) or from the config
 * store (Dashboard, Driver App), never from the file the database was seeded from.
 */

/** The only module that may import the Seed File. */
export const SEED_MODULE = "src/server/config/config-seed.ts";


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
    if (!isUnderSrc(filename) || isSeedModule(filename)) return {};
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
