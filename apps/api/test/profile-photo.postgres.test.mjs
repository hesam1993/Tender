import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer, request } from 'node:http';
import { once } from 'node:events';
import sharp from 'sharp';
import { S3Client, HeadObjectCommand } from '@aws-sdk/client-s3';
import { createDatabase } from '@tender/database';
import { createProfilePhotoStorage } from '@tender/photo-storage';
import { createApplication } from '../dist/application.js';
import { sweepProfilePhotos } from '../../worker/dist/profile-photo-cleanup.js';
import { migrateTestSchema } from '../../../scripts/test-migrations.mjs';

test(
  'verified photo lifecycle uses private SeaweedFS and shares the profile version',
  {
    skip: !process.env.TEST_DATABASE_URL || !process.env.TEST_S3_ENDPOINT,
  },
  async (t) => {
    const schema = `photo_${randomUUID().replaceAll('-', '')}`;
    const database = createDatabase(process.env.TEST_DATABASE_URL);
    const url = new URL(process.env.TEST_DATABASE_URL);
    url.searchParams.set('options', `-csearch_path=${schema}`);
    const db = createDatabase(url.toString());
    const origin = 'https://tender.test';
    const upstream = new URL(process.env.TEST_S3_ENDPOINT);
    let failDiscoveryWrite = false;
    let delayAvatarRead;
    const storeProxy = createServer(async (incoming, outgoing) => {
      const path = incoming.url ?? '';
      if (
        !/^\/tender-profile-photos\/profile-photos\/[a-f0-9-]{36}\/(avatar|discovery)\.webp(?:\?x-id=[A-Za-z]+)?$/.test(
          path,
        )
      ) {
        incoming.resume();
        outgoing.writeHead(400).end();
        return;
      }
      const pathname = path.split('?')[0];
      if (delayAvatarRead && incoming.method === 'GET' && pathname.endsWith('/avatar.webp')) {
        const { promise, release } = delayAvatarRead;
        delayAvatarRead = undefined;
        release();
        await promise;
      }
      if (failDiscoveryWrite && incoming.method === 'PUT' && pathname.endsWith('/discovery.webp')) {
        incoming.resume();
        outgoing.writeHead(503).end();
        return;
      }
      const forwarded = request(
        {
          hostname: upstream.hostname,
          port: upstream.port,
          path,
          method: incoming.method,
          headers: incoming.headers,
        },
        (response) => {
          outgoing.writeHead(response.statusCode, response.headers);
          response.pipe(outgoing);
        },
      );
      forwarded.on('error', () => outgoing.writeHead(502).end());
      incoming.pipe(forwarded);
    }).listen(0, '127.0.0.1');
    await once(storeProxy, 'listening');
    t.after(() => new Promise((resolve) => storeProxy.close(resolve)));
    const env = {
      DATABASE_URL: url.toString(),
      BETTER_AUTH_SECRET: 'profile-photo-synthetic-only-secret-at-least-32',
      PUBLIC_APP_ORIGIN: origin,
      S3_ENDPOINT: `http://127.0.0.1:${storeProxy.address().port}`,
      S3_REGION: 'us-east-1',
      S3_ACCESS_KEY_ID: 'tenderdev',
      S3_SECRET_ACCESS_KEY: 'tender-photo-test-key',
      S3_BUCKET: 'tender-profile-photos',
      NODE_ENV: 'test',
    };
    const old = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]));
    Object.assign(process.env, env);
    const storage = createProfilePhotoStorage({ ...env, S3_ENDPOINT: upstream.origin });
    const s3 = new S3Client({
      endpoint: env.S3_ENDPOINT,
      region: env.S3_REGION,
      forcePathStyle: true,
      credentials: { accessKeyId: env.S3_ACCESS_KEY_ID, secretAccessKey: env.S3_SECRET_ACCESS_KEY },
    });
    const ownedObjects = new Set();
    t.after(async () => {
      try {
        const { rows } = await db.pool
          .query('SELECT id FROM profile_photo_asset')
          .catch(() => ({ rows: [] }));
        for (const { id } of rows) ownedObjects.add(id);
        await Promise.all([...ownedObjects].map((id) => storage.remove(id)));
        await db.close();
        await database.pool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      } finally {
        storage.close();
        s3.destroy();
        await database.close();
        for (const [key, value] of Object.entries(old)) {
          if (value === undefined) delete process.env[key];
          else process.env[key] = value;
        }
      }
    });
    await database.pool.query(`CREATE SCHEMA ${schema}`);
    await migrateTestSchema(db, schema);
    const app = await createApplication({ logger: false }, { shutdownHooks: false });
    t.after(() => app.close());
    await app.listen(0, '127.0.0.1');
    const base = `${await app.getUrl()}/api/v1`;
    const json = (path, method, data, headers = {}) =>
      fetch(base + path, {
        method,
        headers: { Origin: origin, 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify(data),
      });
    async function actor() {
      const email = `photo-${randomUUID()}@example.test`;
      assert.equal(
        (await json('/auth/sign-up', 'POST', { email, password: 'Abcdef1!' })).status,
        202,
      );
      const {
        rows: [{ url }],
      } = await db.pool.query('SELECT url FROM auth_mail_outbox WHERE recipient=$1', [email]);
      assert.equal(
        (await json('/auth/verify-email', 'POST', { token: new URL(url).hash.slice(1) })).status,
        202,
      );
      const signIn = await json('/auth/sign-in', 'POST', { email, password: 'Abcdef1!' });
      assert.equal(signIn.status, 200);
      const Cookie = signIn.headers
        .getSetCookie()
        .map((entry) => entry.split(';')[0])
        .join('; ');
      const { session, user } = await (
        await fetch(base + '/auth/current-session', { headers: { Cookie } })
      ).json();
      return { Cookie, 'X-Tender-Session-Id': session.id, userId: user.id };
    }
    const headers = ({ Cookie, 'X-Tender-Session-Id': session }) => ({
      Cookie,
      'X-Tender-Session-Id': session,
    });
    const path = '/profile/photo';
    const read = (suffix, actor) =>
      fetch(base + path + suffix, { headers: actor ? headers(actor) : {} });
    const image = (background) =>
      sharp({ create: { width: 400, height: 500, channels: 3, background } })
        .png()
        .toBuffer();
    const upload = (actor, operationId, version, bytes, requestOrigin = origin) => {
      const body = new FormData();
      body.set('operation', JSON.stringify({ operationId, version, focal: { x: 0.7, y: 0.2 } }));
      body.set('image', new Blob([bytes], { type: 'image/jpeg' }), 'photo.jpg');
      return fetch(base + path, {
        method: 'PUT',
        body,
        headers: { ...headers(actor), Origin: requestOrigin },
      });
    };
    const owner = await actor();
    const other = await actor();
    const blue = await image('blue');
    const green = await image('green');
    assert.equal((await read('', null)).status, 401);
    const unauthenticated = await upload(
      { Cookie: '', 'X-Tender-Session-Id': owner['X-Tender-Session-Id'] },
      randomUUID(),
      1,
      Buffer.alloc(4_000_001),
    );
    assert.equal(unauthenticated.status, 401);
    assert.deepEqual(await (await read('', owner)).json(), { version: 0, photoId: null });
    assert.equal((await upload(owner, randomUUID(), 1, blue)).status, 409);
    assert.equal(
      (await json('/profile', 'PATCH', { version: 0, displayName: 'Sara' }, headers(owner))).status,
      200,
    );
    assert.equal((await upload(owner, randomUUID(), 1, blue, 'https://wrong.test')).status, 403);
    const oversized = await upload(owner, randomUUID(), 1, Buffer.alloc(4_000_001));
    assert.equal(oversized.status, 413);
    const invalid = await upload(owner, randomUUID(), 1, Buffer.from('fake'));
    assert.equal((await invalid.json()).code, 'invalid-image');

    const op = randomUUID();
    const races = await Promise.all([upload(owner, op, 1, blue), upload(owner, op, 1, blue)]);
    assert.deepEqual(
      races.map((response) => response.status),
      [200, 200],
    );
    const first = await races[0].json();
    assert.deepEqual(await races[1].json(), first);
    const firstId = first.current.photoId;
    ownedObjects.add(firstId);
    assert.equal(first.current.version, 2);
    assert.equal((await upload(owner, op, 1, green)).status, 400);
    const avatar = await read(`/${firstId}/avatar`, owner);
    assert.equal(avatar.status, 200);
    assert.equal(avatar.headers.get('cache-control'), 'no-store');
    assert.equal((await sharp(Buffer.from(await avatar.arrayBuffer())).metadata()).width, 256);
    assert.equal((await read(`/${firstId}/avatar`, other)).status, 404);
    assert.equal(
      (
        await fetch(
          new URL(`/${env.S3_BUCKET}/profile-photos/${firstId}/avatar.webp`, env.S3_ENDPOINT),
        )
      ).status,
      403,
    );

    assert.equal(
      (await json('/profile', 'PATCH', { version: 2, displayName: 'Sára' }, headers(owner))).status,
      200,
    );
    assert.equal((await upload(owner, randomUUID(), 2, green)).status, 409);
    assert.equal((await read(`/${firstId}/avatar`, owner)).status, 200);
    failDiscoveryWrite = true;
    const partial = await upload(owner, randomUUID(), 3, green);
    failDiscoveryWrite = false;
    assert.equal(partial.status, 503);
    assert.deepEqual(await (await read('', owner)).json(), { version: 3, photoId: firstId });
    assert.equal((await read(`/${firstId}/avatar`, owner)).status, 200);
    const continued = Promise.withResolvers();
    const entered = Promise.withResolvers();
    delayAvatarRead = { promise: continued.promise, release: entered.resolve };
    const delayedRead = read(`/${firstId}/avatar`, owner);
    let replacement;
    try {
      await entered.promise;
      replacement = await (await upload(owner, randomUUID(), 3, green)).json();
    } finally {
      continued.resolve();
    }
    assert.equal((await delayedRead).status, 404);
    const secondId = replacement.current.photoId;
    ownedObjects.add(secondId);
    assert.equal(replacement.current.version, 4);
    assert.equal((await read(`/${firstId}/avatar`, owner)).status, 404);
    assert.equal((await (await read(`/operations/${op}`, owner)).json()).status, 'superseded');
    assert.equal((await (await read(`/operations/${op}`, other)).json()).status, 'unknown');
    const removed = await json(
      path,
      'DELETE',
      { operationId: randomUUID(), version: 4 },
      headers(owner),
    );
    assert.deepEqual(await removed.json(), {
      status: 'saved',
      current: { version: 5, photoId: null },
    });
    assert.equal((await read(`/${secondId}/discovery`, owner)).status, 404);
    const last = await (await upload(owner, randomUUID(), 5, blue)).json();
    const lastId = last.current.photoId;
    ownedObjects.add(lastId);
    await db.pool.query('DELETE FROM auth_user WHERE id=$1', [owner.userId]);

    const orphan = randomUUID();
    ownedObjects.add(orphan);
    await storage.put(orphan, 'avatar', blue);
    await db.pool.query('INSERT INTO profile_photo_asset (id) VALUES ($1)', [orphan]);
    const has = (id) =>
      s3.send(
        new HeadObjectCommand({ Bucket: env.S3_BUCKET, Key: `profile-photos/${id}/avatar.webp` }),
      );
    await sweepProfilePhotos(db, storage);
    await assert.rejects(has(firstId), (error) => error.$metadata?.httpStatusCode === 404);
    await assert.rejects(has(lastId), (error) => error.$metadata?.httpStatusCode === 404);
    await assert.rejects(has(secondId), (error) => error.$metadata?.httpStatusCode === 404);
    assert.equal((await has(orphan)).$metadata.httpStatusCode, 200);
    await db.pool.query(
      "UPDATE profile_photo_asset SET cleanup_at=clock_timestamp()-interval '1 second' WHERE id=$1",
      [orphan],
    );
    await sweepProfilePhotos(db, {
      ...storage,
      remove: async () => {
        throw new Error('test outage');
      },
    });
    assert.equal((await has(orphan)).$metadata.httpStatusCode, 200);
    await db.pool.query(
      "UPDATE profile_photo_asset SET cleanup_at=clock_timestamp()-interval '1 second' WHERE id=$1",
      [orphan],
    );
    await sweepProfilePhotos(db, storage);
    await assert.rejects(has(orphan), (error) => error.$metadata?.httpStatusCode === 404);
  },
);
