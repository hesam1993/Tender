import { readFile } from 'node:fs/promises';
// Replay the reviewed journal in an isolated test schema, including expansion migrations.
export async function migrateTestSchema(database, schema) {
  if (!/^[a-z_][a-z0-9_]*$/.test(schema)) throw new Error('Unsafe test schema');
  const directory = new URL('../packages/database/migrations/', import.meta.url);
  const journal = JSON.parse(await readFile(new URL('meta/_journal.json', directory), 'utf8'));
  for (const entry of journal.entries) {
    const sql = await readFile(new URL(`${entry.tag}.sql`, directory), 'utf8');
    await database.pool.query(sql.replaceAll('"public".', `"${schema}".`));
  }
}
