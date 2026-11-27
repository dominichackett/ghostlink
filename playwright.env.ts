import os from "node:os";
import path from "node:path";

// Environment for every server the e2e suite starts. Next.js loads `.env.local` but never overrides a variable that is
// already in process.env (an empty string counts as set), so blanking these keeps the real MySQL settings out of the
// e2e server. `readMysqlEnv` treats an empty value as missing, so the server runs without a database (Req 14.15).
// Tests must never touch a real database.
//
// `GHOSTLINK_CONFIG_SNAPSHOT` points the server at a test-only path under the OS temp dir. `defaultSnapshotPath` treats an
// empty value as "use `.cache/config-snapshot.json`", so a blank would still reach the user's snapshot. The file is named
// per process and never exists before a run, so the server starts from the Seed File (source SEED_FILE) and never reads
// or overwrites the snapshot of the real system.
export const TEST_SNAPSHOT_PATH = path.join(os.tmpdir(), `ghostlink-e2e-${process.pid}`, "config-snapshot.json");

export const BLANK_DB_ENV: Record<string, string> = {
  GHOSTLINK_CONFIG_SNAPSHOT: TEST_SNAPSHOT_PATH,
  MYSQL_HOST: "",
  MYSQL_PORT: "",
  MYSQL_USER: "",
  MYSQL_PASSWORD: "",
  MYSQL_DATABASE: "",
  DATABASE_URL: "",
};
