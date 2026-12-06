import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createDatabase } from '@tender/database';
import { migrateTestSchema } from '../../../scripts/test-migrations.mjs';
import { createApplication } from '../dist/application.js';
import { locationCatalogFixture } from './location-catalog.fixture.mjs';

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
    const locationCatalog = locationCatalogFixture();
    const app = await createApplication(
      { logger: false },
      { shutdownHooks: false, locationCatalog },
    );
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
    const saveLocation = (player, body, requestOrigin = origin) =>
      fetch(base + '/profile/location', {
        method: 'PATCH',
        headers: { ...headers(player), Origin: requestOrigin, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    const saveLevel = (player, body, requestOrigin = origin) =>
      fetch(base + '/profile/playing-level', {
        method: 'PATCH',
        headers: { ...headers(player), Origin: requestOrigin, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    const options = (player, cityId) =>
      fetch(base + '/profile/location/options' + (cityId ? '?cityId=' + cityId : ''), {
        headers: headers(player),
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
    await t.test(
      'a verified player can save and change a level independently with the shared profile version',
      async () => {
        const player = await actor();
        const blank = await (await read(player)).json();
        assert.equal(blank.playingLevel, undefined);
        assert.ok(blank.missingFields.includes('playingLevel'));
        const level = { version: 0, playingLevel: 'advanced' };
        assert.equal((await saveLevel({}, level)).status, 401);
        assert.equal((await saveLevel(player, level, 'https://other.test')).status, 403);
        assert.equal((await saveLevel({ ...player, sessionId: 'stale' }, level)).status, 409);
        for (const invalid of ['professional', null, ['beginner', 'advanced']]) {
          assert.equal((await saveLevel(player, { ...level, playingLevel: invalid })).status, 400);
        }
        assert.equal((await saveLevel(player, { ...level, displayName: 'Injected' })).status, 400);
        assert.deepEqual(await (await read(player)).json(), blank);

        const firstSave = await saveLevel(player, level);
        assert.equal(firstSave.status, 200);
        const saved = await firstSave.json();
        assert.equal(saved.displayName, null);
        assert.equal(saved.location, undefined);
        assert.equal(saved.version, 1);
        assert.equal(saved.playingLevel, 'advanced');
        assert.ok(!saved.missingFields.includes('playingLevel'));
        assert.equal(saved.complete, false);
        assert.deepEqual(await (await read(player)).json(), saved);
        assert.equal((await (await read(second)).json()).playingLevel, undefined);

        const location = await saveLocation(player, {
          version: 1,
          cityId: 'city-a',
          neighborhoodId: 'area-a',
        });
        assert.equal(location.status, 200);
        assert.equal((await location.json()).playingLevel, 'advanced');
        assert.equal((await save(player, { version: 2, displayName: 'Sara' })).status, 200);
        const latest = await (await read(player)).json();
        const conflict = await saveLevel(player, { version: 1, playingLevel: 'beginner' });
        assert.equal(conflict.status, 409);
        assert.deepEqual(await conflict.json(), { status: 'profile-conflict', profile: latest });
        assert.deepEqual(await (await read(player)).json(), latest);

        const outcomes = await Promise.all([
          saveLevel(player, { version: latest.version, playingLevel: 'intermediate' }),
          saveLevel(player, { version: latest.version, playingLevel: 'beginner' }),
        ]);
        assert.deepEqual(outcomes.map(({ status }) => status).sort(), [200, 409]);
        const winner = await outcomes.find(({ status }) => status === 200).json();
        assert.equal(winner.version, latest.version + 1);
        assert.ok(['intermediate', 'beginner'].includes(winner.playingLevel));
        assert.equal(winner.displayName, latest.displayName);
        assert.deepEqual(winner.location, latest.location);
        assert.deepEqual(await (await read(player)).json(), winner);
        assert.equal(
          (await saveLevel(player, { version: winner.version, playingLevel: null })).status,
          400,
        );
        assert.deepEqual(await (await read(player)).json(), winner);
      },
    );

    await t.test('a verified player replaces goals under the shared profile version', async () => {
      const player = await actor();
      const saveGoals = (actor, body, requestOrigin = origin) =>
        fetch(base + '/profile/playing-goals', {
          method: 'PATCH',
          headers: { ...headers(actor), Origin: requestOrigin, 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
      const blank = await (await read(player)).json();
      assert.equal(blank.playingGoals, undefined);
      assert.ok(blank.missingFields.includes('playingGoals'));

      const update = {
        version: 0,
        playingGoals: ['doubles', 'technique_practice', 'singles', 'friendly_practice', 'singles'],
      };
      const firstSave = await saveGoals(player, update);
      assert.equal(firstSave.status, 200);
      const saved = await firstSave.json();
      assert.deepEqual(saved.playingGoals, [
        'friendly_practice',
        'technique_practice',
        'singles',
        'doubles',
      ]);
      assert.equal(saved.displayName, null);
      assert.equal(saved.complete, false);
      assert.ok(!saved.missingFields.includes('playingGoals'));
      assert.deepEqual(await (await read(player)).json(), saved);
      assert.equal((await (await read(second)).json()).playingGoals, undefined);

      for (const playingGoals of [[], ['singles', 'unknown']]) {
        assert.equal(
          (await saveGoals(player, { version: saved.version, playingGoals })).status,
          400,
        );
      }
      assert.equal((await saveGoals({}, update)).status, 401);
      assert.equal((await saveGoals(player, update, 'https://other.test')).status, 403);
      assert.equal((await saveGoals({ ...player, sessionId: 'stale' }, update)).status, 409);
      assert.deepEqual(await (await read(player)).json(), saved);

      const nameSave = await save(player, { version: saved.version, displayName: 'Sara' });
      assert.equal(nameSave.status, 200);
      const named = await nameSave.json();
      assert.deepEqual(named.playingGoals, saved.playingGoals);
      const replacement = { version: saved.version, playingGoals: ['doubles'] };
      const stale = await saveGoals(player, replacement);
      assert.equal(stale.status, 409);
      assert.deepEqual(await stale.json(), { status: 'profile-conflict', profile: named });

      const outcomes = await Promise.all([
        saveGoals(player, { ...replacement, version: named.version }),
        saveGoals(player, { version: named.version, playingGoals: ['singles'] }),
      ]);
      assert.deepEqual(outcomes.map(({ status }) => status).sort(), [200, 409]);
      const winner = await outcomes.find(({ ok }) => ok).json();
      assert.equal(winner.version, named.version + 1);
      assert.equal(winner.displayName, 'Sara');
      assert.equal(winner.playingGoals.length, 1);
      assert.ok(['singles', 'doubles'].includes(winner.playingGoals[0]));
      assert.deepEqual(await (await read(player)).json(), winner);
    });

    await t.test(
      'a verified player saves one daily availability schedule in Tehran time',
      async () => {
        const player = await actor();
        const saveAvailability = (actor, body, requestOrigin = origin) =>
          fetch(base + '/profile/weekly-availability', {
            method: 'PATCH',
            headers: {
              ...headers(actor),
              Origin: requestOrigin,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify(body),
          });
        const blank = await (await read(player)).json();
        assert.equal(blank.weeklyAvailability, undefined);
        assert.ok(blank.missingFields.includes('weeklyAvailability'));

        const firstSave = await saveAvailability(player, {
          version: 0,
          windows: ['evening', 'morning', 'evening'],
        });
        assert.equal(firstSave.status, 200);
        const saved = await firstSave.json();
        assert.deepEqual(saved.weeklyAvailability, {
          windows: ['morning', 'evening'],
          timeZone: 'Asia/Tehran',
        });
        assert.equal(saved.displayName, null);
        assert.equal(saved.complete, false);
        assert.ok(!saved.missingFields.includes('weeklyAvailability'));
        assert.deepEqual(await (await read(player)).json(), saved);
        assert.equal((await (await read(second)).json()).weeklyAvailability, undefined);

        const replacement = { version: saved.version, windows: ['afternoon'] };
        for (const invalid of [
          { ...replacement, windows: [] },
          { ...replacement, windows: ['evening', 'midnight'] },
          { ...replacement, timeZone: 'Europe/Rome' },
        ]) {
          assert.equal((await saveAvailability(player, invalid)).status, 400);
        }
        assert.equal((await saveAvailability({}, replacement)).status, 401);
        assert.equal(
          (await saveAvailability(player, replacement, 'https://other.test')).status,
          403,
        );
        assert.equal(
          (await saveAvailability({ ...player, sessionId: 'stale' }, replacement)).status,
          409,
        );
        assert.deepEqual(await (await read(player)).json(), saved);

        const named = await (
          await save(player, { version: saved.version, displayName: 'Sara' })
        ).json();
        assert.deepEqual(named.weeklyAvailability, saved.weeklyAvailability);
        const stale = await saveAvailability(player, replacement);
        assert.equal(stale.status, 409);
        assert.deepEqual(await stale.json(), { status: 'profile-conflict', profile: named });

        const competing = await Promise.all([
          saveAvailability(player, { ...replacement, version: named.version }),
          saveLocation(player, {
            version: named.version,
            cityId: 'city-a',
            neighborhoodId: 'area-a',
          }),
        ]);
        assert.deepEqual(competing.map(({ status }) => status).sort(), [200, 409]);
        const current = await (await read(player)).json();
        const updated = await saveAvailability(player, {
          ...replacement,
          version: current.version,
        });
        assert.equal(updated.status, 200);
        assert.deepEqual(await updated.json(), {
          ...current,
          version: current.version + 1,
          weeklyAvailability: { windows: ['afternoon'], timeZone: 'Asia/Tehran' },
        });
      },
    );

    await t.test(
      'a verified player saves their catalog location independently of their name',
      async () => {
        const player = await actor();
        const response = await saveLocation(player, {
          version: 0,
          cityId: 'city-a',
          neighborhoodId: 'area-a',
        });
        assert.equal(response.status, 200);
        const current = await (await read(player)).json();
        assert.equal(current.version, 1);
        assert.equal(current.displayName, null);
        assert.equal(current.location.city.id, 'city-a');
        assert.equal(current.location.neighborhood.id, 'area-a');
        assert.deepEqual(current.missingFields, [
          'displayName',
          'playingLevel',
          'playingGoals',
          'weeklyAvailability',
        ]);
      },
    );

    await t.test('catalog rules and profile versions protect the saved selection', async () => {
      const player = await actor();
      const other = await actor();
      assert.equal((await fetch(base + '/profile/location/options')).status, 401);
      assert.equal((await options({ ...player, cookie: other.cookie })).status, 409);
      const cities = await (await options(player)).json();
      assert.deepEqual(
        cities.options.map(({ id }) => id),
        ['city-a', 'city-b', 'city-c'],
      );
      assert.deepEqual(
        (await (await options(player, 'city-a')).json()).options.map(({ id }) => id),
        ['area-a'],
      );
      assert.deepEqual(await (await options(player, 'city-b')).json(), { options: [] });

      const cityA = { version: 0, cityId: 'city-a', neighborhoodId: 'area-a' };
      assert.equal((await saveLocation(player, cityA, 'https://other.test')).status, 403);
      for (const invalid of [
        { ...cityA, cityId: 'unknown' },
        { ...cityA, neighborhoodId: 'area-c' },
        { ...cityA, neighborhoodId: null },
        { ...cityA, userId: other.userId },
      ]) {
        assert.equal((await saveLocation(player, invalid)).status, 400);
      }
      assert.equal((await saveLocation(player, cityA)).status, 200);
      assert.equal((await (await read(other)).json()).version, 0);
      assert.equal((await save(player, { version: 1, displayName: 'Sara' })).status, 200);
      const cityB = { version: 2, cityId: 'city-b', neighborhoodId: null };
      assert.equal((await saveLocation(player, { ...cityB, version: 1 })).status, 409);
      const missingConfirmation = await saveLocation(player, cityB);
      assert.deepEqual(await missingConfirmation.json(), {
        code: 'location-confirmation-required',
      });
      const before = await (await read(player)).json();
      assert.equal(before.location.neighborhood.id, 'area-a');
      const saved = await saveLocation(player, { ...cityB, confirmNeighborhoodRemoval: true });
      assert.equal(saved.status, 200);
      assert.equal((await saved.json()).location.neighborhood, null);
      const after = await (await read(player)).json();
      assert.equal(after.version, 3);
      assert.equal(after.displayName, 'Sara');
      assert.equal(after.location.city.id, 'city-b');
    });

    await t.test('catalog changes preserve the saved display and require repair', async () => {
      const player = await actor();
      const cityA = { version: 0, cityId: 'city-a', neighborhoodId: 'area-a' };
      assert.equal((await saveLocation(player, cityA)).status, 200);
      const area = locationCatalog.neighborhoods.get('city-a')[0];
      const city = locationCatalog.cities[0];
      const originalRead = locationCatalog.readCity;
      try {
        area.active = false;
        const retiredArea = await (await read(player)).json();
        assert.equal(retiredArea.location.status, 'neighborhood-required');
        assert.equal(retiredArea.location.neighborhood.label, area.label);
        assert.ok(retiredArea.missingFields.includes('neighborhood'));
        const clearRetiredArea = await saveLocation(player, {
          ...cityA,
          version: 1,
          neighborhoodId: null,
        });
        assert.equal(clearRetiredArea.status, 409);
        assert.deepEqual(await clearRetiredArea.json(), { code: 'location-confirmation-required' });

        assert.equal((await saveLocation(player, { ...cityA, version: 1 })).status, 400);

        city.active = false;
        const retiredCity = await (await read(player)).json();
        assert.equal(retiredCity.location.status, 'city-unavailable');
        assert.equal(retiredCity.location.city.label, city.label);
        assert.ok(retiredCity.missingFields.includes('city'));

        locationCatalog.readCity = (client) =>
          client.query('SELECT * FROM missing_location_catalog');
        const unavailable = await options(player, 'city-a');
        assert.equal(unavailable.status, 503);
        assert.equal(
          (
            await saveLocation(player, {
              version: 1,
              cityId: 'city-b',
              neighborhoodId: null,
              confirmNeighborhoodRemoval: true,
            })
          ).status,
          503,
        );
        const name = await save(player, { version: 1, displayName: 'Sara' });
        assert.equal(name.status, 200);
        assert.equal((await name.json()).location.status, 'catalog-unavailable');
      } finally {
        area.active = true;
        city.active = true;
        locationCatalog.readCity = originalRead;
      }
      assert.equal((await (await read(player)).json()).displayName, 'Sara');

      const cityOnly = await actor();
      assert.equal(
        (await saveLocation(cityOnly, { version: 0, cityId: 'city-b', neighborhoodId: null }))
          .status,
        200,
      );
      try {
        locationCatalog.neighborhoods.set('city-b', [{ ...area, id: 'area-b' }]);
        const addedCoverage = await (await read(cityOnly)).json();
        assert.equal(addedCoverage.location.status, 'neighborhood-required');
        assert.equal(addedCoverage.location.neighborhood, null);
        assert.ok(addedCoverage.missingFields.includes('neighborhood'));
      } finally {
        locationCatalog.neighborhoods.delete('city-b');
      }
    });

    await database.pool.query('UPDATE auth_user SET email_verified=false WHERE id=$1', [
      first.userId,
    ]);
    assert.equal((await read(first)).status, 401);
    assert.equal((await save(first, { version: 2, displayName: 'Name' })).status, 401);
  },
);
