import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import type { PoolClient } from 'pg';
export * as authSchema from './schema.js';
export type { PoolClient } from 'pg';
export function databaseForClient(client: PoolClient) {
  return drizzle(client);
}
export function createDatabase(connectionString: string) {
  const pool = new Pool({ connectionString, max: 10 });
  return { pool, db: drizzle(pool), close: () => pool.end() };
}
