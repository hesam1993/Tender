import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { createDatabase } from '../packages/database/dist/index.js';

export async function checkTestDatabase(connectionString) {
  if (!connectionString) throw new Error('TEST_DATABASE_URL must name a dedicated test database');
  let url;
  try {
    url = new URL(connectionString);
  } catch {
    throw new Error('TEST_DATABASE_URL must be a PostgreSQL URL');
  }
  if (
    !['postgres:', 'postgresql:'].includes(url.protocol) ||
    !url.hostname ||
    url.pathname.length < 2
  )
    throw new Error('TEST_DATABASE_URL must be a PostgreSQL URL with a database name');

  const database = createDatabase(connectionString);
  try {
    // Test suites require PostGIS and permission to create isolated migration schemas.
    await database.pool.query('SELECT PostGIS_Version()');
    const client = await database.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`CREATE SCHEMA ci_probe_${randomUUID().replaceAll('-', '')}`);
    } finally {
      try {
        await client.query('ROLLBACK');
      } finally {
        client.release();
      }
    }
  } catch {
    throw new Error('Test database must be reachable, support PostGIS, and allow schema creation');
  } finally {
    await database.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await checkTestDatabase(process.env.TEST_DATABASE_URL);
    console.log('Dedicated test database is ready');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
