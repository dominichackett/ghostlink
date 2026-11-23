/**
 * Bundles the AFSK worklet wrappers into .cache/worklets/ so `audioWorklet.addModule` can load them as plain
 * ES modules (Req 1.1, 1.6, 1.7). Next.js does not compile a file that is only reached through `addModule`.
 * server.ts serves them at `/worklets/afsk-encoder.js` and `/worklets/afsk-decoder.js`
 * (src/server/static-worklets.ts), outside public/ (Req 42.3, 42.5). The output is generated, not committed.
 * `--check` fails with exit code 1 when a bundle is out of date.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = resolve(root, ".cache/worklets");
const check = process.argv.includes("--check");

const ENTRIES = [
  { name: "afsk-encoder.js", entry: "src/modem/afsk-encoder.worklet.ts" },
  { name: "afsk-decoder.js", entry: "src/modem/afsk-decoder.worklet.ts" },
] as const;

const normalise = (s: string) => s.replace(/\r\n/g, "\n");

async function main(): Promise<void> {
  let stale = false;
  mkdirSync(outDir, { recursive: true });
  for (const { name, entry } of ENTRIES) {
    const result = await build({
      entryPoints: [resolve(root, entry)],
      bundle: true,
      write: false,
      format: "esm",
      platform: "browser",
      target: "es2020",
      minify: false,
      legalComments: "none",
      // AudioWorkletGlobalScope has no TextDecoder or TextEncoder; the protocol modules need them.
      inject: [resolve(root, "src/modem/worklet-text-codec.ts")],
      logLevel: "silent",
    });
    const next = normalise(result.outputFiles[0].text);
    const target = resolve(outDir, name);
    if (check) {
      const current = existsSync(target) ? normalise(readFileSync(target, "utf8")) : "";
      if (current !== next) {
        console.error(`${target} is out of date. Run \`npm run worklets\`.`);
        stale = true;
      }
    } else {
      writeFileSync(target, next, "utf8");
      console.log(`Wrote ${target}`);
    }
  }
  if (stale) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
