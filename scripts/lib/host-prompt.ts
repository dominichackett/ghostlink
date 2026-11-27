// Input helpers for the Host Commands `admin:create` and `admin:reset-password`
// (ghostlink-admin-maps Req 8.13, 8.14, 25.13).
//
// - A password is read without echo from a terminal in raw mode, or from standard input with `--password-stdin`.
// - A password given as an argument value is refused, because argument values appear in the process list and the
//   shell history (Req 8.14).
// - When standard input is redirected, raw mode does not exist (this is the usual case in Windows PowerShell with a
//   pipe). The hidden prompt then fails with an instruction to use `--password-stdin`, and never reads the password
//   with echo.
// Nothing here writes a password to the output streams.

export interface HostInput {
  /** Reads a visible line (the Admin Username). */
  readLine(prompt: string): Promise<string>;
  /** Reads a value without echo. Rejects with `HostInputError` when the input is not a terminal. */
  readSecret(prompt: string): Promise<string>;
  /** Reads the first line of standard input (for `--password-stdin`). */
  readStdinLine(): Promise<string>;
}

export class HostInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "HostInputError";
  }
}

export type ParsedHostArgs =
  | { ok: true; username?: string; passwordStdin: boolean }
  | { ok: false; message: string };

export const PASSWORD_ARGUMENT_REFUSAL =
  "Refused: a password must not be given as an argument value, because argument values appear in the process list and the shell history. Run the command without --password and type the password at the prompt, or use --password-stdin.";

/**
 * Parses `--username <name>`, `--username=<name>` and `--password-stdin`.
 * `--password`, `--password=<value>` and `-p` are refused with the reason (Req 8.14).
 */
export function parseHostArgs(argv: readonly string[]): ParsedHostArgs {
  let username: string | undefined;
  let passwordStdin = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--password" || arg.startsWith("--password=") || arg === "-p") {
      return { ok: false, message: PASSWORD_ARGUMENT_REFUSAL };
    }
    if (arg === "--password-stdin") {
      passwordStdin = true;
    } else if (arg === "--username") {
      const next = argv[i + 1];
      if (next === undefined || next.startsWith("--")) return { ok: false, message: "--username needs a value. Example: --username alice" };
      username = next;
      i += 1;
    } else if (arg.startsWith("--username=")) {
      username = arg.slice("--username=".length);
    } else {
      return { ok: false, message: `Unknown argument "${arg}". Accepted arguments: --username <name>, --password-stdin.` };
    }
  }
  return { ok: true, username, passwordStdin };
}

/** The part of `process.stdin` the terminal reader uses. */
export interface InputStream {
  isTTY?: boolean;
  setRawMode?: (mode: boolean) => unknown;
  setEncoding?: (encoding: BufferEncoding) => unknown;
  on(event: "data", listener: (chunk: string | Buffer) => void): unknown;
  on(event: "end", listener: () => void): unknown;
  off(event: "data", listener: (chunk: string | Buffer) => void): unknown;
  off(event: "end", listener: () => void): unknown;
  resume(): unknown;
  pause(): unknown;
}

export interface OutputStream {
  write(text: string): unknown;
}

const MAX_STDIN_CHARS = 65_536;

/** A `HostInput` over a terminal (raw mode) or a redirected stream. */
export function createStreamInput(stdin: InputStream, stdout: OutputStream): HostInput {
  const rawAvailable = (): boolean => stdin.isTTY === true && typeof stdin.setRawMode === "function";

  function readRaw(prompt: string, echo: boolean): Promise<string> {
    return new Promise<string>((resolve, reject) => {
      const buf: string[] = [];
      let escape: "none" | "start" | "csi" = "none";
      stdout.write(prompt);
      stdin.setRawMode!(true);
      stdin.setEncoding?.("utf8");
      stdin.resume();

      const finish = (done: () => void): void => {
        stdin.off("data", onData);
        stdin.off("end", onEnd);
        stdin.setRawMode!(false);
        stdin.pause();
        stdout.write("\n");
        done();
      };
      const onEnd = (): void => finish(() => resolve(buf.join("")));
      const onData = (chunk: string | Buffer): void => {
        for (const ch of String(chunk)) {
          if (escape === "start") { escape = ch === "[" ? "csi" : "none"; continue; }
          if (escape === "csi") { if (ch >= "@" && ch <= "~") escape = "none"; continue; }
          if (ch === "\u001b") { escape = "start"; continue; }
          if (ch === "\r" || ch === "\n" || ch === "\u0004") return finish(() => resolve(buf.join("")));
          if (ch === "\u0003") return finish(() => reject(new HostInputError("Cancelled.")));
          if (ch === "\b" || ch === "\u007f") {
            if (buf.length > 0) {
              buf.pop();
              if (echo) stdout.write("\b \b");
            }
            continue;
          }
          if (ch < " ") continue;
          buf.push(ch);
          if (echo) stdout.write(ch);
        }
      };
      stdin.on("data", onData);
      stdin.on("end", onEnd);
    });
  }

  /** First line of a redirected stream. */
  function readFirstLine(): Promise<string> {
    return new Promise<string>((resolve, reject) => {
      let data = "";
      stdin.setEncoding?.("utf8");
      const done = (): void => {
        stdin.off("data", onData);
        stdin.off("end", onEnd);
        stdin.pause();
        resolve(data.split(/\r?\n/, 1)[0] ?? "");
      };
      const onEnd = (): void => done();
      const onData = (chunk: string | Buffer): void => {
        data += String(chunk);
        if (data.length > MAX_STDIN_CHARS) {
          stdin.off("data", onData);
          stdin.off("end", onEnd);
          stdin.pause();
          reject(new HostInputError("Standard input is too long. Pipe only the password."));
        } else if (/\n/.test(data)) {
          done();
        }
      };
      stdin.on("data", onData);
      stdin.on("end", onEnd);
      stdin.resume();
    });
  }

  return {
    async readLine(prompt) {
      if (rawAvailable()) return readRaw(prompt, true);
      stdout.write(prompt);
      return readFirstLine();
    },
    async readSecret(prompt) {
      if (!rawAvailable()) {
        throw new HostInputError(
          "Standard input is not a terminal, so the password cannot be typed without echo. Run the command in a terminal, or pipe the password and add --password-stdin.",
        );
      }
      return readRaw(prompt, false);
    },
    async readStdinLine() {
      if (stdin.isTTY === true) {
        throw new HostInputError("--password-stdin needs the password on standard input. Pipe it in, for example: Get-Content secret.txt | npm run admin:create -- --username alice --password-stdin");
      }
      return readFirstLine();
    },
  };
}
