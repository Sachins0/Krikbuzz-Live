import pg from "pg";
import type { AppConfig } from "../config.js";

const { Pool } = pg;

export type DbPool = pg.Pool;
export type DbClient = pg.PoolClient;

export function createPool(config: Pick<AppConfig, "DATABASE_URL" | "useDatabaseSsl">): DbPool {
  return new Pool({
    connectionString: config.DATABASE_URL,
    ssl: config.useDatabaseSsl ? { rejectUnauthorized: false } : undefined,
    max: 15,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  });
}

export async function withTransaction<T>(
  pool: DbPool,
  fn: (client: DbClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}
