import { randomUUID } from 'node:crypto';
import { writeFile, unlink } from 'node:fs/promises';
import { basename, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { createProfilePhotoStorage } from '@tender/photo-storage';
import { createDatabase } from '@tender/database';
import { migrateTestSchema } from '../../../scripts/test-migrations.mjs';
import { createApplication } from '../dist/application.js';
import { locationCatalogFixture } from './location-catalog.fixture.mjs';
import { RegistrationService } from '../dist/auth/registration.service.js';
import { EmailVerificationService } from '../dist/auth/email-verification.service.js';
if (!process.env.TEST_DATABASE_URL) throw new Error('A separate test database is required');
const manifest = process.env.TENDER_E2E_SCHEMA_FILE;
if (
  !manifest ||
  dirname(manifest) !== tmpdir() ||
  !/^tender-e2e-[a-f0-9-]+\.json$/.test(basename(manifest))
)
  throw new Error('Expected an isolated test schema manifest');
const schema = `signin_e2e_${randomUUID().replaceAll('-', '')}`;
const admin = createDatabase(process.env.TEST_DATABASE_URL);
await admin.pool.query(`CREATE SCHEMA ${schema}`);
const url = new URL(process.env.TEST_DATABASE_URL);
url.searchParams.set('options', `-csearch_path=${schema}`);
const database = createDatabase(url.toString());
const secret = 'e2e-only-secret-with-more-than-thirty-two-characters';
const origin = 'http://127.0.0.1:3000';
Object.assign(process.env, {
  DATABASE_URL: url.toString(),
  BETTER_AUTH_SECRET: secret,
  PUBLIC_APP_ORIGIN: origin,
  NODE_ENV: 'test',
  TRUSTED_PROXY_IPS: '',
  S3_BUCKET: process.env.TEST_S3_ENDPOINT ? 'tender-profile-photos' : '',
  S3_ENDPOINT: process.env.TEST_S3_ENDPOINT ?? '',
  S3_REGION: 'us-east-1',
  S3_ACCESS_KEY_ID: 'tenderdev',
  S3_SECRET_ACCESS_KEY: 'tender-photo-test-key',
});
const photoStorage = createProfilePhotoStorage(process.env);
let photoSchemaReady = false;
let app;
let manifestWritten = false;
let closing = false;
async function close() {
  if (closing) return;
  closing = true;
  if (app) await app.close();
  if (photoStorage && photoSchemaReady) {
    try {
      const { rows } = await database.pool.query('SELECT id FROM profile_photo_asset');
      await Promise.all(rows.map(({ id }) => photoStorage.remove(id)));
    } finally {
      photoStorage.close();
    }
  }
  await database.close();
  if (manifestWritten) await unlink(manifest);
  await admin.pool.query(`DROP SCHEMA ${schema} CASCADE`);
  await admin.close();
}
try {
  await migrateTestSchema(database, schema);
  photoSchemaReady = true;
  const registration = new RegistrationService(database, secret, origin);
  for (const email of ['browser-session@example.test', 'browser-other@example.test']) {
    await registration.submit({ email, password: 'Abcdef1!' }, 'fixture');
    const job = (
      await database.pool.query('SELECT url FROM auth_mail_outbox WHERE recipient=$1', [email])
    ).rows[0];
    if (!(await new EmailVerificationService(database).verify(new URL(job.url).hash.slice(1))))
      throw new Error('Fixture verification failed');
  }
  await writeFile(manifest, JSON.stringify({ schema }), { mode: 0o600, flag: 'wx' });
  manifestWritten = true;
  // This isolated fixture owns signal cleanup, including dropping its schema before exit.
  app = await createApplication(
    { logger: false },
    { shutdownHooks: false, locationCatalog: locationCatalogFixture() },
  );
  await app.listen(3001, '127.0.0.1');
  process.on('SIGTERM', () => {
    void close().then(() => process.exit(0));
  });
  process.on('SIGINT', () => {
    void close().then(() => process.exit(0));
  });
} catch (error) {
  await close();
  throw error;
}
