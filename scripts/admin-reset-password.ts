/**
 * `npm run admin:reset-password -- --username <name> [--password-stdin]`
 *
 * Sets a new password for an Admin Account on the server PC, including when every administrator is locked out
 * (ghostlink-admin-maps Req 25.13, 25.14). The account must change the password at the next sign-in, its lockout is
 * cleared and its sessions are deleted. An unknown username changes nothing and exits non-zero.
 */
import {
  EXIT_FAILED, EXIT_OK, EXIT_USAGE,
  checkPassword, connectMysql, isMain, obtainPassword, readArgs, withConnection,
  type HostDeps,
} from "./lib/host-common";
import { createStreamInput } from "./lib/host-prompt";
import { normaliseUsername } from "../src/server/admin/username";

export async function runAdminResetPassword(argv: readonly string[], deps: HostDeps): Promise<number> {
  const args = readArgs(argv, deps);
  if (!args) return EXIT_USAGE;
  const username = normaliseUsername((args.username ?? "").trim());
  if (username.length === 0) {
    deps.err("--username is required. Example: npm run admin:reset-password -- --username alice");
    return EXIT_USAGE;
  }

  const secret = await obtainPassword(args.passwordStdin, "New password", deps.input);
  if (!secret.ok) { deps.err(secret.message); return EXIT_FAILED; }
  const policy = checkPassword(secret.value, username);
  if (!policy.ok) { deps.err(policy.message); return EXIT_FAILED; }

  const outcome = await withConnection(deps, (service) => service.resetPasswordFromHost(username, secret.value));
  if (!outcome.ok) { deps.err(outcome.message); return EXIT_FAILED; }
  const result = outcome.value;
  if (!result.ok) {
    deps.err(result.code === "NOT_FOUND"
      ? `No administrator account named "${username}" exists. Nothing was changed. Check the username in Settings, then try again.`
      : result.message);
    return EXIT_FAILED;
  }

  deps.out(`Password of "${result.account.username}" replaced. The account must set a new password at the next sign-in. Its lockout is cleared and its sessions are ended.`);
  return EXIT_OK;
}

if (isMain(import.meta.url)) {
  const deps: HostDeps = {
    input: createStreamInput(process.stdin, process.stdout),
    out: (line) => console.log(line),
    err: (line) => console.error(line),
    connect: () => connectMysql(process.env),
  };
  runAdminResetPassword(process.argv.slice(2), deps).then(
    (code) => { process.exitCode = code; },
    (e: unknown) => { console.error(e instanceof Error ? e.message : String(e)); process.exitCode = EXIT_FAILED; },
  );
}
