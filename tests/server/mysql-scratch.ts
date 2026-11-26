import crypto from "node:crypto";
import mysql from "mysql2/promise";

/**
 * Creates a scratch database next to the one named in `MYSQL_TEST_URL` and returns a URL for it. Test files run in
 * parallel workers, so each MySQL suite needs its own database or one file's TRUNCATE races another's inserts.
 * The base database does not have to exist. Call `drop()` in afterAll.
 */
export async function createScratchDb(baseUrl: string): Promise<{ url: string; drop: () => Promise<void> }> {
  const u = new URL(baseUrl);
  const base = u.pathname.replace(/^\//, "") || "ghostlink_test";
  const name = `${base}_${crypto.randomBytes(4).toString("hex")}`;
  const admin = new URL(baseUrl);
  admin.pathname = "/";
  const conn = await mysql.createConnection(admin.toString());
  try {
    await conn.query(`CREATE DATABASE \`${name}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`);
  } finally {
    await conn.end();
  }
  u.pathname = `/${name}`;
  return {
    url: u.toString(),
    drop: async () => {
      const c = await mysql.createConnection(admin.toString());
      try {
        await c.query(`DROP DATABASE IF EXISTS \`${name}\``);
      } finally {
        await c.end();
      }
    },
  };
}
