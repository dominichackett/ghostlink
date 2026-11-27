import type { Rule } from "eslint";

export const SEED_MODULE: string;
export const TEMPORARY_ALLOWLIST: readonly string[];
export function isSeedModule(filename: string): boolean;
export function isTemporarilyAllowed(filename: string): boolean;
declare const rule: Rule.RuleModule;
export default rule;
