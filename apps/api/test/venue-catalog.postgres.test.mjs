import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { createDatabase } from '@tender/database';
import { catalogVenueSnapshotSchema } from '@tender/contracts';
import { migrateTestSchema } from '../../../scripts/test-migrations.mjs';
import { insertMockVenues } from '../scripts/venue-catalog.fixture.mjs';
import { createApplication } from '../dist/application.js';
import { VenueCatalogService } from '../dist/catalog/venue-catalog.service.js';

test('venue catalog lookup', { skip: !process.env.TEST_DATABASE_URL }, async (t) => {
  const schema = `catalog_venue_${randomUUID().replaceAll('-', '')}`;
  const admin = createDatabase(process.env.TEST_DATABASE_URL);
  const url = new URL(process.env.TEST_DATABASE_URL);
  url.searchParams.set('options', `-csearch_path=${schema}`);
  const database = createDatabase(url.toString());
  const environment = {
    DATABASE_URL: url.toString(),
    BETTER_AUTH_SECRET: 'catalog-test-secret-of-more-than-thirty-two-characters',
    PUBLIC_APP_ORIGIN: 'https://tender.test',
    NODE_ENV: 'test',
  };
  const previous = Object.fromEntries(
    Object.keys(environment).map((key) => [key, process.env[key]]),
  );
  let app;
  t.after(async () => {
    try {
      await app?.close();
      await database.close();
      await admin.pool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    } finally {
      await admin.close();
      for (const [key, value] of Object.entries(previous)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });
  await admin.pool.query(`CREATE SCHEMA ${schema}`);
  await migrateTestSchema(database, schema);
  Object.assign(process.env, environment);
  app = await createApplication({ logger: false }, { shutdownHooks: false });
  await app.listen(0, '127.0.0.1');
  const base = (await app.getUrl()) + '/api/v1/catalog';
  const list = (cityId, query = {}) =>
    fetch(`${base}/cities/${cityId}/venues?${new URLSearchParams(query)}`);
  const read = (id) => fetch(`${base}/venues/${id}`);

  await t.test('production migrations leave the venue inventory empty', async () => {
    const response = await list('ir-tehran');
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      cityId: 'ir-tehran',
      hasActiveVenues: false,
      options: [],
      nextCursor: null,
    });
  });

  await insertMockVenues(database);
  await insertMockVenues(database);
  await t.test('name search and neighborhood filters preserve distinct venue IDs', async () => {
    const first = await (await list('ir-tehran', { q: ' كوي ', limit: '1' })).json();
    assert.deepEqual(first, {
      cityId: 'ir-tehran',
      hasActiveVenues: true,
      options: [
        {
          id: 'mock-venue-a',
          label: 'باشگاه آزمایشی کوی تنیس',
          city: { id: 'ir-tehran', label: 'تهران' },
          neighborhood: { id: 'ir-tehran-r8321845', label: 'تجریش' },
        },
      ],
      nextCursor: 'mock-venue-a',
    });
    const next = await (
      await list('ir-tehran', {
        q: 'کوی',
        neighborhoodId: 'ir-tehran-r8321845',
        after: first.nextCursor,
        limit: '1',
      })
    ).json();
    assert.deepEqual(next.options, [{ ...first.options[0], id: 'mock-venue-b' }]);
    assert.equal(next.nextCursor, null);
    const all = await (await list('ir-tehran')).json();
    assert.deepEqual(
      all.options.map(({ id }) => id),
      ['mock-venue-a', 'mock-venue-b', 'mock-venue-c', 'mock-venue-d'],
    );
    assert.equal(all.options.at(-1).neighborhood, null);
    const filtered = await (
      await list('ir-tehran', { neighborhoodId: 'ir-tehran-r8321834' })
    ).json();
    assert.deepEqual(
      filtered.options.map(({ id }) => id),
      ['mock-venue-c'],
    );
    assert.deepEqual(await (await list('ir-tehran', { q: 'unmatched' })).json(), {
      cityId: 'ir-tehran',
      hasActiveVenues: true,
      options: [],
      nextCursor: null,
    });
    assert.equal((await (await list('ir-mashhad')).json()).hasActiveVenues, false);
    assert.equal(
      (await list('ir-tehran', { neighborhoodId: 'ir-mashhad-n3575234091' })).status,
      400,
    );
    assert.equal((await list('ir-tehran', { limit: '31' })).status, 400);
    assert.equal((await list('ir-tehran', { q: '\0' })).status, 400);
    await assert.rejects(
      database.pool.query(
        `UPDATE catalog_venue SET neighborhood_id = 'ir-mashhad-n3575234091'
         WHERE id = 'mock-venue-a'`,
      ),
      { code: '23503' },
    );
    for (const [id, label, searchKey] of [
      ['INVALID', 'باشگاه آزمایشی', 'باشگاهآزمایشی'],
      ['mock-invalid-label', '  ', 'باشگاهآزمایشی'],
      ['mock-invalid-search', 'باشگاه آزمایشی', ''],
    ]) {
      await assert.rejects(
        database.pool.query(
          `INSERT INTO catalog_venue (id, city_id, label, search_key)
           VALUES ($1, 'ir-tehran', $2, $3)`,
          [id, label, searchKey],
        ),
        { code: '23514' },
      );
    }
  });

  await t.test('historical lookup preserves labels without offering retired choices', async () => {
    const retired = await read('mock-venue-e');
    assert.equal(retired.status, 200);
    assert.deepEqual(await retired.json(), {
      id: 'mock-venue-e',
      label: 'باشگاه آزمایشی قدیمی',
      city: { id: 'ir-tehran', label: 'تهران' },
      neighborhood: null,
      status: 'retired',
    });
    assert.equal((await read('unknown-venue')).status, 404);
    assert.equal((await read('INVALID')).status, 400);
    const original = catalogVenueSnapshotSchema.parse(await (await read('mock-venue-a')).json());
    await database.pool.query(
      `UPDATE catalog_neighborhood SET retired_at = now() WHERE id = 'ir-tehran-r8321845'`,
    );
    assert.equal((await list('ir-tehran', { neighborhoodId: 'ir-tehran-r8321845' })).status, 400);
    const cityWide = await (await list('ir-tehran')).json();
    assert.deepEqual(cityWide.options[0], original);
    assert.equal((await (await read('mock-venue-a')).json()).status, 'active');
    await database.pool.query(
      `UPDATE catalog_venue SET label = 'نام اصلاح‌شده' WHERE id = 'mock-venue-a'`,
    );
    await database.pool.query(`UPDATE catalog_city SET retired_at = now() WHERE id = 'ir-tehran'`);
    assert.equal((await list('ir-tehran')).status, 404);
    const historical = await (await read('mock-venue-a')).json();
    assert.equal(historical.label, 'نام اصلاح‌شده');
    assert.equal(historical.status, 'retired');
    assert.equal(original.label, 'باشگاه آزمایشی کوی تنیس');
  });

  await t.test(
    'transactional selection validation rejects stale and out-of-city references',
    async () => {
      await database.pool.query(`UPDATE catalog_city SET retired_at = NULL WHERE id = 'ir-tehran'`);
      const venues = app.get(VenueCatalogService);
      const tx = await database.pool.connect();
      const writer = await database.pool.connect();
      try {
        await tx.query('BEGIN');
        assert.deepEqual(await venues.validateSelection('ir-tehran', 'mock-venue-d', tx), {
          status: 'valid',
          venue: {
            id: 'mock-venue-d',
            label: 'باشگاه آزمایشی نارون',
            city: { id: 'ir-tehran', label: 'تهران' },
            neighborhood: null,
          },
        });
        assert.equal(
          (await venues.validateSelection('ir-tehran', 'mock-venue-e', tx)).status,
          'retired',
        );
        assert.equal(
          (await venues.validateSelection('ir-mashhad', 'mock-venue-a', tx)).status,
          'wrong-city',
        );
        assert.equal(
          (await venues.validateSelection('ir-tehran', 'unknown-venue', tx)).status,
          'unknown-venue',
        );
        await writer.query('BEGIN');
        await writer.query("SET LOCAL lock_timeout = '250ms'");
        await assert.rejects(
          writer.query(`UPDATE catalog_venue SET retired_at = now() WHERE id = 'mock-venue-d'`),
          { code: '55P03' },
        );
      } finally {
        await writer.query('ROLLBACK');
        await tx.query('ROLLBACK');
        writer.release();
        tx.release();
      }
    },
  );

  await t.test('a database outage is not an empty catalog', async () => {
    await database.pool.query('ALTER TABLE catalog_venue RENAME TO unavailable_catalog_venue');
    assert.equal((await list('ir-mashhad')).status, 503);
    assert.equal((await read('mock-venue-a')).status, 503);
  });
});
