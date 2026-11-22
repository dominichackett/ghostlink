// Shared helpers for the local ESLint rules (Req 41.3, 42.1-42.11).

/** Normalises a file path to forward slashes. */
export function normalizePath(filename) {
  return String(filename ?? "").replace(/\\/g, "/");
}

/** True for files inside src/design/, where raw visual values are allowed. */
export function isDesignFile(filename) {
  return /(^|\/)src\/design\//.test(normalizePath(filename));
}

/** True for files inside src/ui/icons/, the only place icon libraries may be imported. */
export function isIconRegistryFile(filename) {
  return /(^|\/)src\/ui\/icons\//.test(normalizePath(filename));
}

/** True for files inside src/copy/, where every string is user-facing. */
export function isCopyFile(filename) {
  return /(^|\/)src\/copy\//.test(normalizePath(filename));
}

/** Emoji detector. Copyright, registered and trademark signs are text, not emoji. */
export const EMOJI_PATTERN = /(?![\u00A9\u00AE\u2122])\p{Extended_Pictographic}|\uFE0F/u;

export function containsEmoji(text) {
  return EMOJI_PATTERN.test(text);
}

/** Returns the static text of a node when it is a string literal or a template without expressions. */
export function staticString(node) {
  if (!node) return null;
  if (node.type === "Literal" && typeof node.value === "string") return node.value;
  if (node.type === "TemplateLiteral" && node.expressions.length === 0) {
    return node.quasis[0].value.cooked ?? node.quasis[0].value.raw;
  }
  return null;
}
