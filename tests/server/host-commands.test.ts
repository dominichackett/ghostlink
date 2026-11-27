// Unit tests for the Host Commands `admin:create` and `admin:reset-password` (ghostlink-admin-maps task 15.3;
// Req 8.13, 8.14, 8.15, 8.16, 25.13, 25.14). The input and the connection are injected; the repo is in memory.
import { PassThrough } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import { runAdminCreate } from "../../scripts/admin-create";
import { runAdminResetPassword } from "../../scripts/admin-reset-password";
import type { HostConnection, HostDeps } from "../../scripts/lib/host-common";
import { createStreamInput, parseHostArgs, type HostInput } from "../../scripts/lib/host-prompt";
import { AdminService } from "../../src/server/admin/admin-service";
import { MemoryAccountRepo } from "../../src/server/admin/memory-account-repo";
import { hashPassword, type ScryptParams } from "../../src/server/admin/password";
import { SESSION_COOKIE_NAME } from "../../src/server/admin/session";

const FAST: ScryptParams = { N: 16, r: 1, p: 1 };
const PW = "correct horse battery";
const NEW_PW = "another long passphrase";

interface Script { lines?: string[]; secrets?: string[]; stdin?: string }

function scriptedInput(s: Script): HostInput & { prompts: string[] } {
  const lines = [...(s.lines ?? [])];
  const secrets = [...(s.secrets ?? [])];
  const prompts: string[] = [];
  return {
    prompts,
    async readLine(p) { prompts.push(p); return lines.shift() ?? ""; },
    async readSecret(p) { prompts.push(p); return secrets.shift() ?? ""; },
    async readStdinLine() { prompts.push("<stdin>"); return s.stdin ?? ""; },
  };
}

function setup(script: Script) {
  const repo = new MemoryAccountRepo();
  const service = new AdminService({ repo, scryptParams: FAST, osUser: () => "tester" });
  const out: string[] = [];
  const err: string[] = [];
  const closes = { count: 0 };
  const connect = vi.fn(async (): Promise<HostConnection> => ({ service, close: async () => { closes.count += 1; } }));
  const input = scriptedInput(script);
  const deps: HostDeps = { input, out: (l) => out.push(l), err: (l) => err.push(l), connect };
  return { repo, service, out, err, closes, connect, deps, input };
}

async function seed(repo: MemoryAccountRepo, username: string, password = PW) {
  const now = new Date();
  return repo.transaction((tx) => hashPassword(password, FAST).then((passwordHash) => tx.insert({
    username, passwordHash, enabled: true, mustChangePassword: false,
    passwordChangedAt: now, createdAt: now, createdBy: "seed",
  })));
}

describe("password arguments (Req 8.14)", () => {
  it("refuses --password, --password=value and -p with the reason", () => {
    for (const argv of [["--password", "x"], ["--password=x"], ["-p", "x"], ["--username", "ann", "--password", "x"]]) {
      const r = parseHostArgs(argv);
      expect(r.ok).toBe(false);
      if (!r.ok) {
        expect(r.message).toContain("process list");
        expect(r.message).toContain("shell history");
      }
    }
  });

  it("accepts --username forms and --password-stdin", () => {
    expect(parseHostArgs(["--username", "ann", "--password-stdin"])).toEqual({ ok: true, username: "ann", passwordStdin: true });
    expect(parseHostArgs(["--username=bob"])).toEqual({ ok: true, username: "bob", passwordStdin: false });
    expect(parseHostArgs(["--username"]).ok).toBe(false);
    expect(parseHostArgs(["--bogus"]).ok).toBe(false);
  });

  it("both commands exit non-zero without connecting or prompting when a password argument is given", async () => {
    const a = setup({});
    expect(await runAdminCreate(["--username", "ann", "--password", PW], a.deps)).not.toBe(0);
    const b = setup({});
    expect(await runAdminResetPassword(["--username", "ann", "--password=" + PW], b.deps)).not.toBe(0);
    for (const s of [a, b]) {
      expect(s.connect).not.toHaveBeenCalled();
      expect(s.input.prompts).toEqual([]);
      expect(s.err.join("\n")).toContain("shell history");
      expect(s.err.join("\n")).not.toContain(PW);
    }
  });
});

describe("admin:create", () => {
  it("creates the first account from two hidden prompts and prints no password (Req 8.13, 8.16)", async () => {
    const s = setup({ lines: ["Alice"], secrets: [PW, PW] });
    expect(await runAdminCreate([], s.deps)).toBe(0);

    const accounts = await s.service.listAccounts();
    expect(accounts).toHaveLength(1);
    expect(accounts[0]).toMatchObject({ username: "alice", enabled: true, mustChangePassword: false });
    expect(s.input.prompts).toHaveLength(3);
    expect(s.out.join("\n")).toContain("alice");
    expect(s.out.join("\n") + s.err.join("\n")).not.toContain(PW);
    expect(s.closes.count).toBe(1);

    const audit = await s.repo.readAudit();
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ part: "ACCOUNT", action: "CREATE", actorKind: "HOST_CLI", actorName: "host-cli:tester", entityKey: "alice" });
    expect(JSON.stringify(audit)).not.toContain(PW);
    // The created password signs in.
    expect((await s.service.signIn("alice", PW)).ok).toBe(true);
  });

  it("creates the account from --username and --password-stdin without any prompt", async () => {
    const s = setup({ stdin: PW });
    expect(await runAdminCreate(["--username", "bob", "--password-stdin"], s.deps)).toBe(0);
    expect(s.input.prompts).toEqual(["<stdin>"]);
    expect((await s.service.listAccounts()).map((a) => a.username)).toEqual(["bob"]);
  });

  it("fails with a non-zero status, names Settings and admin:reset-password, and changes nothing when an account exists (Req 8.15)", async () => {
    const s = setup({ stdin: PW });
    await seed(s.repo, "carol");
    const before = await s.repo.readAudit();
    expect(await runAdminCreate(["--username", "dave", "--password-stdin"], s.deps)).not.toBe(0);
    const text = s.err.join("\n");
    expect(text).toContain("Settings");
    expect(text).toContain("npm run admin:reset-password");
    expect((await s.service.listAccounts()).map((a) => a.username)).toEqual(["carol"]);
    expect(await s.repo.readAudit()).toEqual(before);
    expect(s.closes.count).toBe(1);
  });

  it("validates the username and the password before connecting and prints the rule message", async () => {
    const cases: Array<[Script, string[], string]> = [
      [{ stdin: PW }, ["--username", "a!", "--password-stdin"], "3 to 32 characters"],
      [{ stdin: PW }, ["--username", "host-cli", "--password-stdin"], "reserved"],
      [{ stdin: "short" }, ["--username", "erin", "--password-stdin"], "10 to 128"],
      [{ stdin: "password123" }, ["--username", "erin", "--password-stdin"], "common passwords"],
      [{ stdin: "erin.the.admin" }, ["--username", "erin.the.admin", "--password-stdin"], "equals the username"],
      [{ secrets: [PW, NEW_PW] }, ["--username", "erin"], "differ"],
    ];
    for (const [script, argv, fragment] of cases) {
      const s = setup(script);
      expect(await runAdminCreate(argv, s.deps)).not.toBe(0);
      expect(s.err.join("\n")).toContain(fragment);
      expect(s.connect).not.toHaveBeenCalled();
    }
  });

  it("needs --username when the password comes from standard input", async () => {
    const s = setup({ stdin: PW });
    expect(await runAdminCreate(["--password-stdin"], s.deps)).not.toBe(0);
    expect(s.connect).not.toHaveBeenCalled();
  });

  it("reports a connection failure, exits non-zero and does not throw", async () => {
    const s = setup({ stdin: PW });
    s.connect.mockRejectedValueOnce(new Error("Missing environment variables: MYSQL_HOST"));
    expect(await runAdminCreate(["--username", "ann", "--password-stdin"], s.deps)).not.toBe(0);
    expect(s.err.join("\n")).toContain("MYSQL_HOST");
    expect(s.err.join("\n")).not.toContain(PW);
  });

  it("closes the pool when the database request throws", async () => {
    const s = setup({ stdin: PW });
    vi.spyOn(s.repo, "transaction").mockRejectedValueOnce(new Error("boom"));
    expect(await runAdminCreate(["--username", "ann", "--password-stdin"], s.deps)).not.toBe(0);
    expect(s.closes.count).toBe(1);
  });
});

describe("admin:reset-password", () => {
  it("replaces the password by prompt, sets must-change, clears the lockout and ends sessions (Req 25.13)", async () => {
    const s = setup({ secrets: [NEW_PW, NEW_PW] });
    const row = await seed(s.repo, "alice");
    const signedIn = await s.service.signIn("alice", PW);
    if (!signedIn.ok) throw new Error("setup sign-in failed");
    await s.repo.transaction((tx) => tx.update(row.id, { failedCount: 4, lockedUntil: new Date(Date.now() + 600_000) }));

    expect(await runAdminResetPassword(["--username", "Alice"], s.deps)).toBe(0);

    const after = (await s.service.listAccounts())[0];
    expect(after).toMatchObject({ username: "alice", mustChangePassword: true, lockedUntil: null });
    const auth = await s.service.authenticate(`${SESSION_COOKIE_NAME}=${signedIn.token}`, { allowPasswordChangeRequired: true });
    expect(auth.ok).toBe(false);
    expect((await s.service.signIn("alice", PW)).ok).toBe(false);
    const again = await s.service.signIn("alice", NEW_PW);
    expect(again.ok && again.mustChangePassword).toBe(true);

    const audit = (await s.repo.readAudit()).filter((e) => e.part === "ACCOUNT");
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ actorKind: "HOST_CLI", actorName: "host-cli:tester", entityKey: "alice" });
    expect(s.out.join("\n") + s.err.join("\n") + JSON.stringify(audit)).not.toContain(NEW_PW);
    expect(s.closes.count).toBe(1);
  });

  it("reads the password with --password-stdin", async () => {
    const s = setup({ stdin: NEW_PW });
    await seed(s.repo, "alice");
    expect(await runAdminResetPassword(["--username", "alice", "--password-stdin"], s.deps)).toBe(0);
    expect(s.input.prompts).toEqual(["<stdin>"]);
    expect((await s.service.signIn("alice", NEW_PW)).ok).toBe(true);
  });

  it("exits non-zero for an unknown username and changes nothing (Req 25.14)", async () => {
    const s = setup({ stdin: NEW_PW });
    await seed(s.repo, "alice");
    const before = await s.repo.readAudit();
    expect(await runAdminResetPassword(["--username", "nobody", "--password-stdin"], s.deps)).not.toBe(0);
    expect(s.err.join("\n")).toContain("nobody");
    expect(await s.repo.readAudit()).toEqual(before);
    expect((await s.service.signIn("alice", PW)).ok).toBe(true);
    expect(s.closes.count).toBe(1);
  });

  it("requires --username and validates the password before connecting", async () => {
    const a = setup({ stdin: NEW_PW });
    expect(await runAdminResetPassword(["--password-stdin"], a.deps)).not.toBe(0);
    expect(a.connect).not.toHaveBeenCalled();

    const b = setup({ stdin: "short" });
    expect(await runAdminResetPassword(["--username", "alice", "--password-stdin"], b.deps)).not.toBe(0);
    expect(b.err.join("\n")).toContain("10 to 128");
    expect(b.connect).not.toHaveBeenCalled();
  });
});

describe("stream input (raw mode and redirected stdin)", () => {
  class FakeTty extends PassThrough {
    isTTY = true;
    raw: boolean[] = [];
    setRawMode = (m: boolean) => { this.raw.push(m); return this; };
  }
  const sink = () => {
    const chunks: string[] = [];
    return { chunks, write: (t: string) => { chunks.push(t); return true; } };
  };

  it("reads a secret in raw mode without echo, honours backspace and restores the terminal", async () => {
    const stdin = new FakeTty();
    const stdout = sink();
    const pending = createStreamInput(stdin, stdout).readSecret("Password: ");
    stdin.write("abcX\u007fd\u001b[A");
    stdin.write("e\r");
    expect(await pending).toBe("abcde");
    expect(stdin.raw).toEqual([true, false]);
    expect(stdout.chunks.join("")).toBe("Password: \n");
  });

  it("Ctrl-C cancels the prompt", async () => {
    const stdin = new FakeTty();
    const pending = createStreamInput(stdin, sink()).readSecret("Password: ");
    stdin.write("ab\u0003");
    await expect(pending).rejects.toThrow("Cancelled");
    expect(stdin.raw).toEqual([true, false]);
  });

  it("echoes a username line in raw mode", async () => {
    const stdin = new FakeTty();
    const stdout = sink();
    const pending = createStreamInput(stdin, stdout).readLine("Admin Username: ");
    stdin.write("ann\n");
    expect(await pending).toBe("ann");
    expect(stdout.chunks.join("")).toContain("ann");
  });

  it("refuses a hidden prompt on redirected stdin and points to --password-stdin", async () => {
    const stdin = Object.assign(new PassThrough(), { isTTY: false });
    await expect(createStreamInput(stdin, sink()).readSecret("Password: ")).rejects.toThrow("--password-stdin");
  });

  it("runAdminCreate on redirected stdin without --password-stdin fails before connecting", async () => {
    const s = setup({});
    s.deps.input = createStreamInput(Object.assign(new PassThrough(), { isTTY: false }), sink());
    expect(await runAdminCreate(["--username", "ann"], s.deps)).not.toBe(0);
    expect(s.err.join("\n")).toContain("--password-stdin");
    expect(s.connect).not.toHaveBeenCalled();
  });

  it("reads the first line of redirected stdin, dropping the line ending", async () => {
    const stdin = Object.assign(new PassThrough(), { isTTY: false });
    const pending = createStreamInput(stdin, sink()).readStdinLine();
    stdin.end(`${PW}\r\nsecond line\r\n`);
    expect(await pending).toBe(PW);
  });

  it("--password-stdin on a terminal explains that input must be piped", async () => {
    await expect(createStreamInput(new FakeTty(), sink()).readStdinLine()).rejects.toThrow("Pipe");
  });
});
