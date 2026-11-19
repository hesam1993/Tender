import { randomUUID } from 'node:crypto';
import { createDatabase } from '@tender/database';
import { migrateTestSchema } from '../../../scripts/test-migrations.mjs';
import { createApplication } from '../dist/application.js';
import { RegistrationService } from '../dist/auth/registration.service.js';
import { EmailVerificationService } from '../dist/auth/email-verification.service.js';
if (!process.env.TEST_DATABASE_URL) throw new Error('A separate test database is required');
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
});
let app;
let closing = false;
async function close() {
  if (closing) return;
  closing = true;
  if (app) await app.close();
  await database.close();
  await admin.pool.query(`DROP SCHEMA ${schema} CASCADE`);
  await admin.close();
}
try {
  await migrateTestSchema(database, schema);
  const registration = new RegistrationService(database, secret, origin);
  for (const email of ['browser-session@example.test', 'browser-other@example.test']) {
    await registration.submit({ email, password: 'Abcdef1!' }, 'fixture');
    const job = (
      await database.pool.query('SELECT url FROM auth_mail_outbox WHERE recipient=$1', [email])
    ).rows[0];
    if (!(await new EmailVerificationService(database).verify(new URL(job.url).hash.slice(1))))
      throw new Error('Fixture verification failed');
  }
  // This isolated fixture owns signal cleanup, including dropping its schema before exit.
  app = await createApplication({ logger: false }, { shutdownHooks: false });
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
