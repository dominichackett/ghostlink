/**
 * Writes src/design/tokens.css from toCssVariables() (Req 41.1, 41.2).
 * `--check` fails with exit code 1 when regenerating would change the file.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { toCssVariables } from "../src/design/tokens";

const target = resolve(dirname(fileURLToPath(import.meta.url)), "../src/design/tokens.css");
const next = toCssVariables();

if (process.argv.includes("--check")) {
  const current = existsSync(target) ? readFileSync(target, "utf8") : "";
  if (current.replace(/\r\n/g, "\n") !== next) {
    console.error("src/design/tokens.css is out of date. Run `npm run tokens` and commit the result.");
    process.exit(1);
  }
  console.log("tokens.css is up to date.");
} else {
  writeFileSync(target, next, "utf8");
  console.log(`Wrote ${target}`);
}
