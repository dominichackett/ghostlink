import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { BLANK_DB_ENV } from "../../playwright.env";

// E2E servers must never reach a real database, whatever `.env.local` or the shell holds (testing rules).
// Next.js does not override variables already in process.env, so each server is started with these keys set to "".

const ROOT = process.cwd();
const REQUIRED_KEYS = ["MYSQL_HOST", "MYSQL_PORT", "MYSQL_USER", "MYSQL_PASSWORD", "MYSQL_DATABASE", "DATABASE_URL"];

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (p.endsWith(".ts")) out.push(p);
  }
  return out;
}

describe("e2e servers get a blanked database environment", () => {
  it("blanks every MYSQL_* key and DATABASE_URL", () => {
    for (const k of REQUIRED_KEYS) expect(BLANK_DB_ENV[k], k).toBe("");
  });

  it("points GHOSTLINK_CONFIG_SNAPSHOT at a test-only path outside .cache", () => {
    const p = BLANK_DB_ENV.GHOSTLINK_CONFIG_SNAPSHOT;
    expect(p).toBeTruthy();
    expect(path.isAbsolute(p)).toBe(true);
    expect(p.split(/[\\/]/)).not.toContain(".cache");
    expect(path.resolve(p)).not.toBe(path.resolve(ROOT, ".cache", "config-snapshot.json"));
    expect(existsSync(p)).toBe(false);
  });

  it.each(["playwright.config.ts", "playwright.sr.config.ts"])("%s webServer env spreads BLANK_DB_ENV", (file) => {
    const src = readFileSync(path.join(ROOT, file), "utf8");
    const web = src.slice(src.indexOf("webServer"));
    expect(web).toMatch(/env:\s*\{\s*\.\.\.BLANK_DB_ENV\b/);
  });

  it("every e2e file that spawns server.ts blanks the database environment", () => {
    const files = [...walk(path.join(ROOT, "tests", "e2e")), ...walk(path.join(ROOT, "tests", "e2e-sr"))];
    const spawners = files.filter((f) => /spawn(Sync)?\(/.test(readFileSync(f, "utf8")) && /server\.ts/.test(readFileSync(f, "utf8")));
    expect(spawners.length).toBeGreaterThan(0);
    for (const f of spawners) expect(readFileSync(f, "utf8"), f).toMatch(/\.\.\.BLANK_DB_ENV/);
  });
});
