import type { PoolClient } from '@tender/database';

// Issuance and consumption must take the same cross-instance account lock.
export async function lockAuthEmail(client: PoolClient, email: string) {
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`email:${email}`]);
}
