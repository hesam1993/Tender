import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createDatabase } from '@tender/database';
import { migrateTestSchema } from '../../../scripts/test-migrations.mjs';
import { createApplication } from '../dist/application.js';

test(
  'verified players own one partial profile and concurrent saves compare its version',
  {
    skip: !process.env.TEST_DATABASE_URL,
  },
  async (t) => {
    const schema = `profile_${randomUUID().replaceAll('-', '')}`;
    const admin = createDatabase(process.env.TEST_DATABASE_URL);
    const url = new URL(process.env.TEST_DATABASE_URL);
    url.searchParams.set('options', `-csearch_path=${schema}`);
    const database = createDatabase(url.toString());
    const origin = 'https://tender.test';
    const env = {
      DATABASE_URL: url.toString(),
      BETTER_AUTH_SECRET: 'profile-test-secret-over-thirty-two-characters',
      PUBLIC_APP_ORIGIN: origin,
      NODE_ENV: 'test',
    };
    const old = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]));
    t.after(async () => {
      await database.close();
      try {
        await admin.pool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      } finally {
        await admin.close();
        for (const [key, value] of Object.entries(old)) {
          if (value === undefined) delete process.env[key];
          else process.env[key] = value;
        }
      }
    });
    await admin.pool.query(`CREATE SCHEMA ${schema}`);
    await migrateTestSchema(database, schema);
    Object.assign(process.env, env);
    const app = await createApplication({ logger: false }, { shutdownHooks: false });
    t.after(() => app.close());
    await app.listen(0, '127.0.0.1');
    const base = `${await app.getUrl()}/api/v1`;
    const post = (path, body) =>
      fetch(base + path, {
        method: 'POST',
        headers: { Origin: origin, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    async function actor() {
      const email = `profile-${randomUUID()}@example.test`;
      assert.equal((await post('/auth/sign-up', { email, password: 'Abcdef1!' })).status, 202);
      const link = (
        await database.pool.query('SELECT url FROM auth_mail_outbox WHERE recipient=$1', [email])
      ).rows[0].url;
      assert.equal(
        (await post('/auth/verify-email', { token: new URL(link).hash.slice(1) })).status,
        202,
      );
      const signIn = await post('/auth/sign-in', { email, password: 'Abcdef1!' });
      assert.equal(signIn.status, 200);
      const cookie = signIn.headers
        .getSetCookie()
        .map((entry) => entry.split(';')[0])
        .join('; ');
      const { user, session } = await (
        await fetch(base + '/auth/current-session', { headers: { Cookie: cookie } })
      ).json();
      return { cookie, userId: user.id, sessionId: session.id };
    }
    const headers = (actor) => ({
      Cookie: actor.cookie,
      'X-Tender-Session-Id': actor.sessionId,
    });
    const read = (actor) => fetch(base + '/profile', { headers: headers(actor) });
    const save = (actor, body, requestOrigin = origin) =>
      fetch(base + '/profile', {
        method: 'PATCH',
        headers: { ...headers(actor), Origin: requestOrigin, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    const first = await actor();
    const second = await actor();
    const initial = await read(first);
    assert.equal(initial.status, 200);
    assert.equal(initial.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await initial.json(), {
      displayName: null,
      version: 0,
      complete: false,
      missingFields: ['displayName', 'city', 'playingLevel', 'playingGoals', 'weeklyAvailability'],
    });
    assert.equal((await fetch(base + '/profile')).status, 401);
    assert.equal((await save(first, { version: 0, displayName: '۱۲۳' })).status, 400);
    assert.equal(
      (await save(first, { version: 0, displayName: 'Sara', userId: second.userId })).status,
      400,
    );
    assert.equal(
      (await save(first, { version: 0, displayName: 'Sara' }, 'https://wrong.test')).status,
      403,
    );
    assert.equal(
      (await save({ ...first, cookie: second.cookie }, { version: 0, displayName: 'Sara' })).status,
      409,
    );

    const submissions = await Promise.all([
      save(first, { version: 0, displayName: '  علی‌رضا  ' }),
      save(first, { version: 0, displayName: '  علی‌رضا  ' }),
    ]);
    assert.deepEqual(submissions.map((response) => response.status).sort(), [200, 409]);
    const saved = {
      displayName: 'علی‌رضا',
      version: 1,
      complete: false,
      missingFields: ['city', 'playingLevel', 'playingGoals', 'weeklyAvailability'],
    };
    assert.deepEqual(await submissions.find((response) => response.ok).json(), saved);
    assert.deepEqual(await submissions.find((response) => response.status === 409).json(), {
      status: 'profile-conflict',
      profile: saved,
    });
    assert.deepEqual(await (await read(first)).json(), saved);
    assert.equal((await (await read(second)).json()).displayName, null);
    const update = await save(first, { version: 1, displayName: 'Sara' });
    assert.equal(update.status, 200);
    assert.deepEqual(await update.json(), { ...saved, displayName: 'Sara', version: 2 });
    assert.equal((await save(first, { version: 1, displayName: 'Name' })).status, 409);
    assert.equal((await save(second, { version: 0, displayName: 'Sara' })).status, 200);
    assert.equal((await (await read(first)).json()).displayName, 'Sara');
    await database.pool.query('UPDATE auth_user SET email_verified=false WHERE id=$1', [
      first.userId,
    ]);
    assert.equal((await read(first)).status, 401);
    assert.equal((await save(first, { version: 2, displayName: 'Name' })).status, 401);
  },
);
