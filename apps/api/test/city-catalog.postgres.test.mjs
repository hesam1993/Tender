import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createDatabase } from '@tender/database';
import { migrateTestSchema } from '../../../scripts/test-migrations.mjs';
import { createApplication } from '../dist/application.js';

test(
  'the five launch cities are searchable, paginated, and historically resolvable in PostgreSQL',
  { skip: !process.env.TEST_DATABASE_URL },
  async (t) => {
    const schema = `catalog_city_${randomUUID().replaceAll('-', '')}`;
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
    const endpoint = (await app.getUrl()) + '/api/v1/catalog/cities';
    async function list(params = {}) {
      const response = await fetch(endpoint + '?' + new URLSearchParams(params));
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      return response.json();
    }

    const first = await list({ limit: '2' });
    const second = await list({ limit: '2', after: first.nextCursor });
    const third = await list({ limit: '2', after: second.nextCursor });
    assert.equal(first.nextCursor, 'ir-karaj');
    assert.equal(second.nextCursor, 'ir-shiraz');
    assert.equal(third.nextCursor, null);
    assert.deepEqual(
      [...first.options, ...second.options, ...third.options],
      [
        { id: 'ir-isfahan', label: 'اصفهان' },
        { id: 'ir-karaj', label: 'کرج' },
        { id: 'ir-mashhad', label: 'مشهد' },
        { id: 'ir-shiraz', label: 'شیراز' },
        { id: 'ir-tehran', label: 'تهران' },
      ],
    );
    assert.deepEqual((await list({ q: ' كَ ر‌ج ' })).options, [{ id: 'ir-karaj', label: 'کرج' }]);
    assert.deepEqual((await list({ q: 'ShIrAz' })).options, [{ id: 'ir-shiraz', label: 'شیراز' }]);
    assert.deepEqual(await list({ q: '%' }), { options: [], nextCursor: null });
    assert.equal((await fetch(endpoint + '?limit=31')).status, 400);
    assert.equal((await fetch(endpoint + '?limit=1&limit=2')).status, 400);

    const karaj = await fetch(endpoint + '/ir-karaj');
    assert.deepEqual(await karaj.json(), {
      id: 'ir-karaj',
      label: 'کرج',
      status: 'active',
      neighborhoodCoverage: 'pending-review',
    });
    assert.equal((await fetch(endpoint + '/ir-unknown')).status, 404);

    await database.pool.query('UPDATE catalog_city SET retired_at = now() WHERE id = $1', [
      'ir-karaj',
    ]);
    assert.deepEqual(await list({ q: 'کرج' }), { options: [], nextCursor: null });
    const retired = await fetch(endpoint + '/ir-karaj');
    assert.equal(retired.status, 200);
    assert.deepEqual(await retired.json(), {
      id: 'ir-karaj',
      label: 'کرج',
      status: 'retired',
      neighborhoodCoverage: 'pending-review',
    });

    await database.pool.query('ALTER TABLE catalog_city RENAME TO unavailable_catalog_city');
    assert.equal((await fetch(endpoint)).status, 503);
    assert.equal((await fetch(endpoint + '/ir-karaj')).status, 503);
  },
);
