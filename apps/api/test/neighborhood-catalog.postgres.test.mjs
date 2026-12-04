import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createDatabase } from '@tender/database';
import { migrateTestSchema } from '../../../scripts/test-migrations.mjs';
import { createApplication } from '../dist/application.js';
import { NeighborhoodCatalogService } from '../dist/catalog/neighborhood-catalog.service.js';

test(
  'the neighborhood catalog distinguishes review status, city-only coverage, and scoped selections',
  { skip: !process.env.TEST_DATABASE_URL },
  async (t) => {
    const schema = `catalog_area_${randomUUID().replaceAll('-', '')}`;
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
    t.after(async () => {
      await database.close();
      try {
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
    const app = await createApplication({ logger: false }, { shutdownHooks: false });
    t.after(() => app.close());
    await app.listen(0, '127.0.0.1');
    const base = (await app.getUrl()) + '/api/v1/catalog/cities/';
    const areas = (cityId, query = {}) =>
      fetch(base + cityId + '/neighborhoods?' + new URLSearchParams(query));
    const validate = (cityId, neighborhoodId) =>
      fetch(
        base +
          cityId +
          '/location?' +
          new URLSearchParams(neighborhoodId ? { neighborhoodId } : {}),
      );
    const resolve = (cityId, neighborhoodId) =>
      fetch(base + cityId + '/neighborhoods/' + neighborhoodId);
    const tehran = 'ir-tehran';
    const karaj = 'ir-karaj';
    const mashhad = 'ir-mashhad';

    await t.test(
      'the release contains all five reviewed inventories with stable published provenance',
      async () => {
        const release = JSON.parse(
          await readFile(
            new URL('../../web/public/catalog/iran-neighborhoods.json', import.meta.url),
            'utf8',
          ),
        );
        assert.equal(release.license, 'ODbL-1.0');
        assert.equal(release.attribution, '© OpenStreetMap contributors');
        assert.match(release.sourceSha256, /^[0-9a-f]{64}$/);
        assert.deepEqual(
          release.cities.map(({ id, neighborhoods }) => [id, neighborhoods.length]),
          [
            [tehran, 508],
            [mashhad, 215],
            ['ir-isfahan', 252],
            [karaj, 123],
            ['ir-shiraz', 279],
          ],
        );
        const expected = release.cities.flatMap(({ id: cityId, neighborhoods }) =>
          neighborhoods.map(({ id, label, source }) => ({ id, cityId, label, source })),
        );
        assert.equal(new Set(expected.map(({ id }) => id)).size, 1377);
        assert.ok(
          expected.every(
            ({ id, cityId, source }) =>
              id.startsWith(cityId + '-') && /^(node|way|relation)\/\d+$/.test(source),
          ),
        );
        const { rows } = await database.pool.query(
          'SELECT id, city_id AS "cityId", label FROM catalog_neighborhood ORDER BY id COLLATE "C"',
        );
        assert.deepEqual(
          rows,
          expected
            .map(({ id, cityId, label }) => ({ id, cityId, label }))
            .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
        );
        const knownLocations = [
          [tehran, 'تجریش', 'ir-tehran-r8321845'],
          [mashhad, 'قاسم آباد', 'ir-mashhad-n3575234091'],
          ['ir-isfahan', 'مرداویج', 'ir-isfahan-r20190192'],
          [karaj, 'گوهردشت', 'ir-karaj-r8688668'],
          ['ir-shiraz', 'معالی آباد', 'ir-shiraz-r10054981'],
        ];
        for (const [cityId, label, neighborhoodId] of knownLocations) {
          const response = await areas(cityId, { q: label, limit: '10' });
          assert.equal(response.status, 200);
          const found = await response.json();
          assert.equal(found.coverage, 'neighborhoods');
          assert.ok(found.options.some(({ id }) => id === neighborhoodId));
          assert.equal((await validate(cityId, neighborhoodId)).status, 200);
        }
        // Two distinct places with a common Persian name retain separate selectable IDs.
        const duplicateName = await (await areas('ir-shiraz', { q: 'قصرالدشت' })).json();
        assert.equal(duplicateName.options.length, 2);
        assert.equal(new Set(duplicateName.options.map(({ label }) => label)).size, 2);
        assert.equal((await validate(mashhad, 'ir-tehran-r8321845')).status, 400);
      },
    );

    // Model pending, empty and retired inventories inside this isolated test schema.
    await database.pool.query('DELETE FROM catalog_neighborhood');
    await database.pool.query('UPDATE catalog_city SET neighborhoods_reviewed = false');

    assert.deepEqual(await (await areas(tehran)).json(), {
      cityId: tehran,
      coverage: 'pending-review',
      options: [],
      nextCursor: null,
    });
    assert.equal((await validate(tehran)).status, 409);
    assert.equal((await areas('ir-unknown')).status, 404);

    const insertArea =
      'INSERT INTO catalog_neighborhood (id, city_id, label, search_key) VALUES ($1, $2, $3, $4)';
    await assert.rejects(
      database.pool.query(insertArea, ['area-missing', 'ir-unknown', 'محله', 'محله']),
      { code: '23503' },
    );
    await database.pool.query(insertArea, ['area-a', tehran, 'کوی آزمایشی الف', 'کویآزمایشیالف']);
    await database.pool.query(insertArea, ['area-b', tehran, 'محله آزمایشی ب', 'محلهآزمایشیب']);
    await database.pool.query(insertArea, ['area-c', mashhad, 'محله آزمایشی ج', 'محلهآزمایشیج']);

    assert.equal((await resolve(mashhad, 'area-c')).status, 404);
    assert.deepEqual((await (await areas(mashhad)).json()).options, []);
    assert.equal((await validate(mashhad, 'area-c')).status, 409);
    await database.pool.query(
      'UPDATE catalog_city SET neighborhoods_reviewed = true WHERE id = ANY($1)',
      [[tehran, karaj, mashhad]],
    );
    const first = await (await areas(tehran, { limit: '1' })).json();
    assert.deepEqual(first, {
      cityId: tehran,
      coverage: 'neighborhoods',
      options: [{ id: 'area-a', label: 'کوی آزمایشی الف' }],
      nextCursor: 'area-a',
    });
    assert.deepEqual(await (await areas(tehran, { limit: '1', after: first.nextCursor })).json(), {
      cityId: tehran,
      coverage: 'neighborhoods',
      options: [{ id: 'area-b', label: 'محله آزمایشی ب' }],
      nextCursor: null,
    });
    assert.deepEqual((await (await areas(tehran, { q: ' كوي' })).json()).options, first.options);
    assert.deepEqual(await (await areas(tehran, { q: 'unmatched' })).json(), {
      cityId: tehran,
      coverage: 'neighborhoods',
      options: [],
      nextCursor: null,
    });
    assert.deepEqual(await (await validate(tehran, 'area-a')).json(), {
      city: { id: tehran, label: 'تهران' },
      neighborhood: { id: 'area-a', label: 'کوی آزمایشی الف' },
    });
    assert.equal((await validate(tehran)).status, 400);

    // The catalog consumer can retain the city lock through its own profile transaction.
    const save = await database.pool.connect();
    const writer = await database.pool.connect();
    try {
      await save.query('BEGIN');
      const service = app.get(NeighborhoodCatalogService);
      assert.equal((await service.validateSelection(tehran, 'area-a', save)).status, 'valid');
      await writer.query('BEGIN');
      await writer.query("SET LOCAL lock_timeout = '250ms'");
      await assert.rejects(
        writer.query('UPDATE catalog_city SET neighborhoods_reviewed = false WHERE id = $1', [
          tehran,
        ]),
        { code: '55P03' },
      );
      await save.query('COMMIT');
    } finally {
      await writer.query('ROLLBACK');
      await save.query('ROLLBACK');
      writer.release();
      save.release();
    }
    assert.equal((await validate(tehran, 'area-c')).status, 400);
    assert.equal((await validate(tehran, 'area-unknown')).status, 400);
    assert.equal((await resolve(tehran, 'area-c')).status, 404);
    assert.equal((await validate(karaj, 'area-a')).status, 400);
    assert.deepEqual(await (await areas(karaj)).json(), {
      cityId: karaj,
      coverage: 'city-only',
      options: [],
      nextCursor: null,
    });
    assert.deepEqual(await (await validate(karaj)).json(), {
      city: { id: karaj, label: 'کرج' },
      neighborhood: null,
    });

    await database.pool.query('UPDATE catalog_neighborhood SET retired_at = now() WHERE id = $1', [
      'area-a',
    ]);
    assert.equal((await validate(tehran, 'area-a')).status, 400);
    assert.equal((await (await resolve(tehran, 'area-a')).json()).status, 'retired');
    assert.deepEqual(
      (await (await areas(tehran)).json()).options.map(({ id }) => id),
      ['area-b'],
    );
    await database.pool.query('UPDATE catalog_city SET retired_at = now() WHERE id = $1', [
      mashhad,
    ]);
    assert.equal((await areas(mashhad)).status, 404);
    assert.equal((await validate(mashhad, 'area-c')).status, 404);
    assert.equal((await (await resolve(mashhad, 'area-c')).json()).status, 'retired');

    await database.pool.query(
      'ALTER TABLE catalog_neighborhood RENAME TO unavailable_catalog_neighborhood',
    );
    assert.equal((await areas(tehran)).status, 503);
    assert.equal((await validate(tehran, 'area-b')).status, 503);
  },
);
