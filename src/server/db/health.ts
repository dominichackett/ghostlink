import type { Pool } from "mysql2/promise";

// Health probe (Req 14.19, 14.20).

export type DbStatus = "available" | "unavailable";

export interface HealthReport {
  status: "ok";
  database: DbStatus;
}

/** Pings MySQL. Never throws: any failure or timeout reports `unavailable`. */
export async function probeDatabase(pool: Pick<Pool, "query"> | undefined, timeoutMs = 2000): Promise<DbStatus> {
  if (!pool) return "unavailable";
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      pool.query("SELECT 1"),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("timeout")), timeoutMs);
      }),
    ]);
    return "available";
  } catch {
    return "unavailable";
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function healthReport(pool: Pick<Pool, "query"> | undefined, timeoutMs?: number): Promise<HealthReport> {
  return { status: "ok", database: await probeDatabase(pool, timeoutMs) };
}
