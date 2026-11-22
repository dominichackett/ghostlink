import mysql from "mysql2/promise";
import type { Pool, PoolOptions } from "mysql2/promise";
import type { SystemConfig } from "../../../config/config-schema";
import { readMysqlEnv } from "../config-provider";
import { withBackoff, type RetryHooks } from "./retry";

// Connection Pool (Req 14.1, 14.3, 14.10, 14.11). Credentials come from environment variables only.

type DbConfig = SystemConfig["db"];
type Env = Record<string, string | undefined>;

export function buildPoolOptions(db: Pick<DbConfig, "poolSize">, env: Env = process.env): PoolOptions {
  const { host, port, user, password } = readMysqlEnv(env);
  return {
    host,
    port,
    user,
    password,
    database: env.MYSQL_DATABASE || "ghostlink",
    charset: "utf8mb4",
    timezone: "Z",
    connectionLimit: db.poolSize,
    waitForConnections: true,
    dateStrings: false,
  };
}

/** Creates the pool. Each new connection is pinned to UTC (Req 14.3). */
export function createPool(db: Pick<DbConfig, "poolSize">, env: Env = process.env): Pool {
  const pool = mysql.createPool(buildPoolOptions(db, env));
  // The promise pool wraps the callback pool, which emits `connection`.
  pool.pool.on("connection", (conn) => {
    conn.query("SET time_zone = '+00:00'");
  });
  return pool;
}

/**
 * Verifies connectivity, retrying with exponential backoff (Req 14.12), then calls
 * `onConnected` (the container's `notifyPoolConnected`, which runs migrations once).
 */
export async function connectWithRetry(
  pool: Pool,
  db: DbConfig,
  onConnected?: () => void | Promise<void>,
  hooks?: RetryHooks,
): Promise<void> {
  await withBackoff(
    async () => {
      const conn = await pool.getConnection();
      try {
        await conn.query("SELECT 1");
      } finally {
        conn.release();
      }
    },
    {
      initialDelayMs: db.retryInitialDelayMs,
      maxDelayMs: db.retryMaxDelayMs,
      maxAttempts: db.retryMaxAttempts,
    },
    hooks,
  );
  await onConnected?.();
}
