/**
 * `npm run admin:create -- [--username <name>] [--password-stdin]`
 *
 * Creates the first Admin Account on the server PC (ghostlink-admin-maps Req 8.13-8.16). The MYSQL_* variables come
 * from the environment (npm loads `.env.local`). The username comes from `--username` or a prompt. The password is
 * typed twice without echo, or read from standard input with `--password-stdin`. A password argument is refused.
 * Exits non-zero when an account already exists or any step fails.
 */
import {
  EXIT_FAILED, EXIT_OK, EXIT_USAGE,
  checkNewUsername, checkPassword, connectMysql, isMain, obtainPassword, obtainUsername, readArgs, withConnection,
  type HostDeps,
} from "./lib/host-common";
import { createStreamInput } from "./lib/host-prompt";

export async function runAdminCreate(argv: readonly string[], deps: HostDeps): Promise<number> {
  const args = readArgs(argv, deps);
  if (!args) return EXIT_USAGE;

  // Everything is validated before a connection is opened (Req 8.13).
  const rawName = await obtainUsername(args, deps.input);
  if (!rawName.ok) { deps.err(rawName.message); return EXIT_FAILED; }
  const name = checkNewUsername(rawName.value);
  if (!name.ok) { deps.err(name.message); return EXIT_FAILED; }

  const secret = await obtainPassword(args.passwordStdin, "Password", deps.input);
  if (!secret.ok) { deps.err(secret.message); return EXIT_FAILED; }
  const policy = checkPassword(secret.value, name.value);
  if (!policy.ok) { deps.err(policy.message); return EXIT_FAILED; }

  const outcome = await withConnection(deps, (service) => service.createFirstAccountFromHost(name.value, secret.value));
  if (!outcome.ok) { deps.err(outcome.message); return EXIT_FAILED; }
  const result = outcome.value;
  if (!result.ok) { deps.err(result.message); return EXIT_FAILED; }

  deps.out(`Administrator account "${result.account.username}" created. Sign in at Settings with that username and the password you entered.`);
  return EXIT_OK;
}

if (isMain(import.meta.url)) {
  const deps: HostDeps = {
    input: createStreamInput(process.stdin, process.stdout),
    out: (line) => console.log(line),
    err: (line) => console.error(line),
    connect: () => connectMysql(process.env),
  };
  runAdminCreate(process.argv.slice(2), deps).then(
    (code) => { process.exitCode = code; },
    (e: unknown) => { console.error(e instanceof Error ? e.message : String(e)); process.exitCode = EXIT_FAILED; },
  );
}
