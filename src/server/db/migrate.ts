import path from "node:path";
import type { Pool } from "mysql2/promise";
import { drizzle } from "drizzle-orm/mysql2";
import { migrate } from "drizzle-orm/mysql2/migrator";

/**
 * Applies the generated drizzle-kit migrations (Req 14.5). Pass as the container's
 * `runMigrations` hook so it runs once on the first successful connect.
 */
export async function runMigrations(
  pool: Pool,
  migrationsFolder: string = path.resolve(process.cwd(), "drizzle"),
): Promise<void> {
  await migrate(drizzle(pool), { migrationsFolder });
}
