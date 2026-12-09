import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createDatabase } from '@tender/database';
import { migrateTestSchema } from '../../../scripts/test-migrations.mjs';
import { createApplication } from '../dist/application.js';
import { insertMockVenues } from '../scripts/venue-catalog.fixture.mjs';

test(
  'preferred venues share the profile version and city changes remove them atomically',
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
    await insertMockVenues(database);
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
    const saveLocation = (player, body, requestOrigin = origin) =>
      fetch(base + '/profile/location', {
        method: 'PATCH',
        headers: { ...headers(player), Origin: requestOrigin, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    const player = await actor();
    const updateVenues = (body) =>
      fetch(base + '/profile/preferred-venues', {
        method: 'PATCH',
        headers: { ...headers(player), Origin: origin, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    const city = { cityId: 'ir-tehran', neighborhoodId: 'ir-tehran-r8321845' };
    const otherCity = { cityId: 'ir-mashhad', neighborhoodId: 'ir-mashhad-n3575234091' };

    await t.test(
      'About me saves and clears only its own field under the shared version',
      async () => {
        const author = await actor();
        const patch = (path, body, session = headers(author)) =>
          fetch(base + '/profile/' + path, {
            method: 'PATCH',
            headers: { ...session, Origin: origin, 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          });
        assert.equal((await saveLocation(author, { ...city, version: 0 })).status, 200);
        assert.equal(
          (await patch('playing-goals', { version: 1, playingGoals: ['singles'] })).status,
          200,
        );
        assert.equal(
          (await patch('weekly-availability', { version: 2, windows: ['evening'] })).status,
          200,
        );
        const courts = await patch('preferred-venues', { version: 3, venueIds: ['mock-venue-a'] });
        assert.equal(courts.status, 200);
        const before = await courts.json();
        const aboutMe = 'می‌روم 🎾\n\n<t> Café https://example.test';
        assert.equal((await patch('about-me', { version: 4, aboutMe }, {})).status, 401);
        assert.equal(
          (await patch('about-me', { version: 4, aboutMe, userId: player.userId })).status,
          400,
        );
        const long = await patch('about-me', { version: 4, aboutMe: '🎾'.repeat(301) });
        assert.equal(long.status, 400);
        assert.equal((await long.json()).field, 'aboutMe');
        const saved = await patch('about-me', { version: 4, aboutMe: '  ' + aboutMe + '\n' });
        assert.equal(saved.status, 200);
        const current = { ...before, version: 5, aboutMe };
        assert.deepEqual(await saved.json(), current);
        assert.deepEqual(await (await read(author)).json(), current);
        assert.equal((await (await read(player)).json()).aboutMe, undefined);
        const stale = await patch('about-me', { version: 4, aboutMe: ' ' });
        assert.equal(stale.status, 409);
        assert.deepEqual(await stale.json(), { status: 'profile-conflict', profile: current });
        const cleared = await patch('about-me', { version: 5, aboutMe: '  \n  ' });
        assert.equal(cleared.status, 200);
        assert.deepEqual(await cleared.json(), { ...before, version: 6 });
        assert.deepEqual(await (await read(author)).json(), { ...before, version: 6 });
      },
    );

    assert.equal((await updateVenues({ version: 0, venueIds: ['mock-venue-a'] })).status, 400);
    assert.equal((await saveLocation(player, { ...city, version: 0 })).status, 200);
    const saved = await updateVenues({ version: 1, venueIds: ['mock-venue-d', 'mock-venue-a'] });
    assert.equal(saved.status, 200);
    const selected = await saved.json();
    assert.equal(selected.version, 2);
    assert.deepEqual(
      selected.preferredVenues.map(({ id }) => id),
      ['mock-venue-a', 'mock-venue-d'],
    );
    assert.ok(!selected.missingFields.includes('preferredVenues'));
    // An older API instance updates the city column without clearing preferences.
    await assert.rejects(
      database.pool.query(
        `UPDATE player_profile SET city_id = 'ir-mashhad', city_label = 'مشهد' WHERE user_id = $1`,
        [player.userId],
      ),
      { code: '23514' },
    );
    assert.equal((await updateVenues({ version: 1, venueIds: [] })).status, 409);
    assert.equal((await updateVenues({ version: 2, venueIds: ['mock-venue-e'] })).status, 400);
    assert.equal((await updateVenues({ version: 2, venueIds: ['unknown-venue'] })).status, 400);

    await database.pool.query(
      "INSERT INTO catalog_venue (id, city_id, label, search_key) VALUES ('mock-mashhad', 'ir-mashhad', 'آزمایشی', 'آزمایشی')",
    );
    assert.equal((await updateVenues({ version: 2, venueIds: ['mock-mashhad'] })).status, 400);
    const sameCity = await saveLocation(player, {
      cityId: 'ir-tehran',
      neighborhoodId: 'ir-tehran-r8321834',
      version: 2,
    });
    assert.deepEqual((await sameCity.json()).preferredVenues, selected.preferredVenues);

    await database.pool.query(
      "UPDATE catalog_venue SET retired_at = now() WHERE id = 'mock-venue-a'",
    );
    await database.pool.query(
      "UPDATE catalog_neighborhood SET retired_at = now() WHERE id = 'ir-tehran-r8321834'",
    );
    const retired = await (await read(player)).json();
    assert.equal(retired.location.status, 'neighborhood-required');
    assert.equal(retired.preferredVenues[0].status, 'unavailable');
    assert.equal(retired.preferredVenues[0].label, selected.preferredVenues[0].label);
    await database.pool.query('ALTER TABLE catalog_venue RENAME TO unavailable_catalog_venue');
    try {
      const unavailable = await (await read(player)).json();
      assert.equal(unavailable.preferredVenues[0].status, 'unknown');
      assert.equal(unavailable.preferredVenues.length, 2);
      assert.equal(
        (await updateVenues({ version: 3, venueIds: ['mock-venue-a', 'mock-venue-c'] })).status,
        503,
      );
    } finally {
      await database.pool.query('ALTER TABLE unavailable_catalog_venue RENAME TO catalog_venue');
    }

    const repairedLater = await updateVenues({
      version: 3,
      venueIds: ['mock-venue-a', 'mock-venue-c'],
    });
    assert.equal(repairedLater.status, 200);
    const afterEdit = await repairedLater.json();
    assert.deepEqual(
      afterEdit.preferredVenues.map(({ id }) => id),
      ['mock-venue-a', 'mock-venue-c'],
    );
    assert.equal(afterEdit.preferredVenues[0].status, 'unavailable');
    const rebased = await updateVenues({ version: 3, venueIds: ['mock-venue-a', 'mock-venue-e'] });
    assert.equal(rebased.status, 409);
    const conflict = await rebased.json();
    assert.deepEqual(conflict.invalidPreferredVenueIds, ['mock-venue-e']);
    assert.deepEqual(conflict.profile, afterEdit);

    const legacy = { ...otherCity, version: 4, confirmNeighborhoodRemoval: true };
    const missingConsent = await saveLocation(player, legacy);
    assert.equal(missingConsent.status, 409);
    const consent = await missingConsent.json();
    assert.equal(consent.code, 'venue-removal-confirmation-required');
    assert.equal(typeof consent.message, 'string');
    assert.equal(
      (
        await saveLocation(player, {
          ...legacy,
          confirmVenueRemovals: ['mock-venue-a', 'mock-venue-d'],
        })
      ).status,
      409,
    );
    assert.deepEqual(await (await read(player)).json(), afterEdit);

    await database.pool.query("UPDATE catalog_city SET retired_at = now() WHERE id = 'ir-tehran'");
    assert.equal(
      (await updateVenues({ version: 4, venueIds: ['mock-venue-a', 'mock-venue-b'] })).status,
      400,
    );
    assert.equal((await updateVenues({ version: 4, venueIds: ['mock-venue-a'] })).status, 200);
    const stale = await saveLocation(player, {
      ...legacy,
      confirmVenueRemovals: ['mock-venue-a', 'mock-venue-c'],
    });
    assert.equal(stale.status, 409);
    assert.equal((await stale.json()).status, 'profile-conflict');
    const moved = await saveLocation(player, {
      ...legacy,
      version: 5,
      confirmVenueRemovals: ['mock-venue-a'],
    });
    assert.equal(moved.status, 200);
    const result = await moved.json();
    assert.equal(result.location.city.id, 'ir-mashhad');
    assert.equal(result.version, 6);
    assert.deepEqual(result.preferredVenues ?? [], []);
    const empty = await updateVenues({ version: 6, venueIds: [] });
    assert.equal(empty.status, 200);
    assert.deepEqual((await empty.json()).missingFields, result.missingFields);
  },
);
