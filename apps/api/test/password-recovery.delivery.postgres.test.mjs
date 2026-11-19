import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { createDatabase } from '@tender/database';
import { migrateTestSchema } from '../../../scripts/test-migrations.mjs';
import { createApplication } from '../dist/application.js';
import { deliverAuthMail } from '../../worker/dist/auth-mail.js';
import { createAuthMailDelivery } from '../../worker/dist/auth-mail-transport.js';
import nodemailer from 'nodemailer';
import { createRequire } from 'node:module';
const { SMTPServer } = createRequire(new URL('../../worker/package.json', import.meta.url))(
  'smtp-server',
);
const digest = (token) => createHash('sha256').update(token).digest('hex');

test(
  'real recovery requests enforce privacy, purpose isolation, limits and durable transport without credential mutations',
  { skip: !process.env.TEST_DATABASE_URL },
  async (t) => {
    const schema = `reset_http_${randomUUID().replaceAll('-', '')}`;
    const admin = createDatabase(process.env.TEST_DATABASE_URL);
    await admin.pool.query(`CREATE SCHEMA ${schema}`);
    const url = new URL(process.env.TEST_DATABASE_URL);
    url.searchParams.set('options', `-csearch_path=${schema}`);
    const db = createDatabase(url.toString());
    const q = (sql, args) => db.pool.query(sql, args);
    const keys = [
      'DATABASE_URL',
      'BETTER_AUTH_SECRET',
      'PUBLIC_APP_ORIGIN',
      'NODE_ENV',
      'TRUSTED_PROXY_IPS',
    ];
    const previous = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
    Object.assign(process.env, {
      DATABASE_URL: url.toString(),
      BETTER_AUTH_SECRET: 'recovery-test-secret-with-more-than-thirty-two-characters',
      PUBLIC_APP_ORIGIN: 'https://tender.test',
      NODE_ENV: 'test',
      TRUSTED_PROXY_IPS: '',
    });
    const apps = [];
    const output = [];
    const consoleDelivery = createAuthMailDelivery(
      { NODE_ENV: 'development', AUTH_MAIL_TRANSPORT: 'console' },
      (s) => output.push(s),
    );
    let smtp, transport;
    try {
      await migrateTestSchema(db, schema);
      for (let i = 0; i < 2; i++) {
        const app = await createApplication({ logger: false });
        await app.listen(0, '127.0.0.1');
        apps.push(app);
      }
      const bases = await Promise.all(apps.map((app) => app.getUrl()));
      const post = (path, body, i = 0, headers = {}) =>
        fetch(`${bases[i]}/api/v1/auth/${path}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Origin: 'https://tender.test',
            ...headers,
          },
          body: JSON.stringify(body),
        });
      const request = (email, i = 0, headers) =>
        post('password-recovery-requests', { email }, i, headers);
      const age = (email, seconds = 61) =>
        q(
          "UPDATE auth_email_request SET created_at=clock_timestamp()-$2*interval '1 second' WHERE scope=$1 AND created_at>clock_timestamp()-interval '1 hour'",
          [`reset:${email}`, seconds],
        );
      const link = async (email) =>
        (
          await q("SELECT * FROM auth_email_link WHERE email=$1 AND purpose='password-reset'", [
            email,
          ])
        ).rows[0];
      const jobs = async () => (await q('SELECT * FROM auth_mail_outbox ORDER BY id')).rows;
      const immutable = async () =>
        Promise.all(
          ['auth_user', 'auth_account', 'auth_session', 'auth_logout_binding'].map(
            async (table) => (await q(`SELECT * FROM ${table} ORDER BY 1,2`)).rows,
          ),
        );
      const drain = async (sender = consoleDelivery.transport) => {
        while (await deliverAuthMail(db, sender, consoleDelivery.from)) {
          /* finite persisted jobs */
        }
      };
      for (const email of [
        'known@example.test',
        'unverified@example.test',
        'restricted@example.test',
        'missing@example.test',
        'retry@example.test',
        'smtp@example.test',
      ]) {
        assert.equal((await post('sign-up', { email, password: 'Abcdef1!' })).status, 202);
      }
      await q("UPDATE auth_user SET email_verified=true WHERE email='known@example.test'");
      await q("UPDATE auth_user SET status='suspended' WHERE email='restricted@example.test'");
      await q(
        "DELETE FROM auth_account WHERE user_id=(SELECT id FROM auth_user WHERE email='missing@example.test')",
      );
      const signIn = await post('sign-in', { email: 'known@example.test', password: 'Abcdef1!' });
      assert.equal(signIn.status, 200);
      const cookie = signIn.headers
        .getSetCookie()
        .map((x) => x.split(';')[0])
        .join('; ');
      const before = await immutable();
      await drain();

      await t.test(
        'strict public transport/input, spoofed IP ignored, known/unknown results and cooldown equivalent',
        async () => {
          assert.equal(
            (
              await post('password-recovery-requests', {
                email: 'known@example.test',
                purpose: 'verification',
              })
            ).status,
            400,
          );
          assert.equal(
            (await request('known@example.test', 0, { Origin: 'https://evil.test' })).status,
            403,
          );
          assert.equal((await request('known@example.test', 0, { Origin: '' })).status, 403);
          assert.equal(
            (await request('known@example.test', 0, { 'Content-Type': 'text/plain' })).status,
            403,
          );
          const known = await request(' KNOWN@EXAMPLE.TEST ', 0, {
            'X-Forwarded-For': '203.0.113.10',
            Cookie: cookie,
          });
          const unknown = await request('unknown@example.test', 1, {
            'X-Forwarded-For': '203.0.113.11',
          });
          assert.equal(known.status, 202);
          assert.equal(unknown.status, 202);
          assert.deepEqual(await known.json(), await unknown.json());
          for (const r of [known, unknown]) {
            assert.equal(r.headers.get('cache-control'), 'no-store');
            assert.equal(r.headers.get('set-cookie'), null);
          }
          assert.equal(
            (await q("SELECT DISTINCT scope FROM auth_email_request WHERE scope LIKE 'ip:%'"))
              .rowCount,
            1,
          );
          const a = await request('known@example.test', 1),
            b = await request(' UNKNOWN@EXAMPLE.TEST ');
          assert.equal(a.status, 429);
          assert.equal(b.status, 429);
          assert.deepEqual(await a.json(), await b.json());
          assert.ok(Number(a.headers.get('retry-after')) <= 60);
          assert.equal(await link('unknown@example.test'), undefined);
        },
      );
      await t.test(
        'verified, unverified and restricted credential owners get bound 30-minute v2 links without changing state',
        async () => {
          for (const email of [
            'unverified@example.test',
            'restricted@example.test',
            'missing@example.test',
          ])
            assert.equal((await request(email)).status, 202);
          for (const email of [
            'known@example.test',
            'unverified@example.test',
            'restricted@example.test',
          ]) {
            const l = await link(email);
            assert.equal(l.email, email);
            const {
              rows: [binding],
            } = await q(
              `SELECT o.version, o.expires_at=l.expires_at AS exact_expiry,
          extract(epoch FROM l.expires_at-clock_timestamp()) AS remaining,
          l.user_id=u.id AS owner, o.url FROM auth_mail_outbox o
          JOIN auth_email_link l ON l.token_hash=o.token_hash JOIN auth_user u ON u.email=l.email
          WHERE l.email=$1 AND l.purpose='password-reset'`,
              [email],
            );
            assert.equal(binding.version, 2);
            assert.equal(binding.exact_expiry, true);
            assert.equal(binding.owner, true);
            assert.ok(binding.remaining > 1790 && binding.remaining <= 1800);
            const target = new URL(binding.url);
            assert.equal(target.origin, 'https://tender.test');
            assert.equal(target.pathname, '/password/reset');
            assert.equal(target.search, '');
            assert.equal(digest(target.hash.slice(1)), l.token_hash);
          }
          assert.equal(await link('missing@example.test'), undefined);
          assert.deepEqual(await immutable(), before);
        },
      );
      await t.test(
        'reset and verification budgets/links are independent and reset tokens cannot verify',
        async () => {
          const reset = await link('unverified@example.test');
          const verification = (
            await q("SELECT * FROM auth_email_link WHERE email=$1 AND purpose='verification'", [
              'unverified@example.test',
            ])
          ).rows[0];
          const j = (await jobs()).find((j) => j.token_hash === reset.token_hash);
          assert.deepEqual(
            await (await post('verify-email', { token: new URL(j.url).hash.slice(1) })).json(),
            { verified: false },
          );
          assert.deepEqual(await link('unverified@example.test'), reset);
          await q(
            "UPDATE auth_email_request SET created_at=clock_timestamp()-interval '61 seconds' WHERE scope='verify:unverified@example.test'",
          );
          assert.equal(
            (await post('verification-requests', { email: 'unverified@example.test' })).status,
            202,
          );
          assert.notEqual(
            (
              await q(
                "SELECT token_hash FROM auth_email_link WHERE email=$1 AND purpose='verification'",
                ['unverified@example.test'],
              )
            ).rows[0].token_hash,
            verification.token_hash,
          );
          assert.deepEqual(await link('unverified@example.test'), reset);
          assert.equal((await request('unverified@example.test')).status, 429);
        },
      );
      await t.test(
        'cross-instance concurrent issuance admits one and rejected requests preserve the current link',
        async () => {
          const responses = await Promise.all([
            request('retry@example.test'),
            request(' RETRY@EXAMPLE.TEST ', 1),
          ]);
          assert.deepEqual(responses.map((r) => r.status).sort(), [202, 429]);
          const old = await link('retry@example.test');
          assert.equal((await request('retry@example.test', 1)).status, 429);
          assert.deepEqual(await link('retry@example.test'), old);
          assert.equal(
            (
              await q(
                "SELECT * FROM auth_mail_outbox WHERE version=2 AND recipient='retry@example.test'",
              )
            ).rowCount,
            1,
          );
        },
      );
      await t.test(
        'failed replacement rolls back link/outbox/address reservation and retains committed IP attempt',
        async () => {
          const old = await link('retry@example.test');
          await age('retry@example.test');
          const previousJobs = await jobs();
          const count = async (scope) =>
            Number(
              (await q('SELECT count(*) AS n FROM auth_email_request WHERE scope=$1', [scope]))
                .rows[0].n,
            );
          const scope = (
            await q("SELECT DISTINCT scope FROM auth_email_request WHERE scope LIKE 'ip:%'")
          ).rows[0].scope;
          const ipCount = await count(scope),
            addressCount = await count('reset:retry@example.test');
          await q(`CREATE FUNCTION fail_recovery_job() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.version=2 THEN RAISE EXCEPTION 'synthetic outbox failure'; END IF; RETURN NEW; END $$;
        CREATE TRIGGER fail_recovery_job BEFORE INSERT ON auth_mail_outbox FOR EACH ROW EXECUTE FUNCTION fail_recovery_job()`);
          const orig = console.error;
          console.error = () => {};
          try {
            assert.equal((await request('retry@example.test', 1)).status, 503);
          } finally {
            console.error = orig;
            await q('DROP TRIGGER fail_recovery_job ON auth_mail_outbox');
          }
          assert.deepEqual(await link('retry@example.test'), old);
          assert.deepEqual(await jobs(), previousJobs);
          assert.equal(await count('reset:retry@example.test'), addressCount);
          assert.equal(await count(scope), ipCount + 1);
          assert.equal((await request('retry@example.test')).status, 202);
          assert.notEqual((await link('retry@example.test')).token_hash, old.token_hash);
        },
      );
      await t.test(
        'known/unknown cooldown and rolling-hour boundaries enforce three requests and then recover',
        async () => {
          for (const email of ['known@example.test', 'unknown@example.test']) {
            await age(email, 59);
            assert.equal((await request(email)).status, 429);
            await age(email, 60);
            assert.equal((await request(email)).status, 202);
            await age(email, 61);
            const third = await request(email, 1);
            assert.equal(third.status, 202);
            assert.ok((await third.json()).retryAfter > 3500);
            await age(email, 3599);
            assert.equal((await request(email)).status, 429);
            await age(email, 3600);
            assert.equal((await request(email)).status, 202);
          }
        },
      );
      await t.test(
        'producer jobs survive transport failure/restart; console delivery uses the same token, id and expiry',
        async () => {
          await drain();
          await age('retry@example.test');
          assert.equal((await request('retry@example.test')).status, 202);
          const l = await link('retry@example.test'),
            j = (await jobs()).find((j) => j.token_hash === l.token_hash);
          const reservations = (await q('SELECT * FROM auth_email_request ORDER BY id')).rows;
          const original = console.error;
          console.error = () => {};
          try {
            await drain({
              sendMail: async () => {
                throw new Error('transient private transport failure');
              },
            });
          } finally {
            console.error = original;
          }
          assert.equal(
            (await q('SELECT attempts FROM auth_mail_outbox WHERE id=$1', [j.id])).rows[0].attempts,
            1,
          );
          await q(
            "UPDATE auth_mail_outbox SET available_at=clock_timestamp()-interval '1 second' WHERE id=$1",
            [j.id],
          );
          const restarted = createDatabase(url.toString());
          const start = output.length;
          try {
            assert.equal(
              await deliverAuthMail(restarted, consoleDelivery.transport, consoleDelivery.from),
              true,
            );
          } finally {
            await restarted.close();
          }
          assert.equal(output.length, start + 1);
          assert.ok(output.at(-1).includes(j.url));
          assert.ok(output.at(-1).includes('۳۰ دقیقه'));
          const sent = (await q('SELECT * FROM auth_mail_outbox WHERE id=$1', [j.id])).rows[0];
          assert.ok(sent.sent_at);
          assert.equal(sent.url, null);
          assert.equal(sent.expires_at.getTime(), j.expires_at.getTime());
          assert.deepEqual(await link('retry@example.test'), l);
          assert.deepEqual(
            (await q('SELECT * FROM auth_email_request ORDER BY id')).rows,
            reservations,
          );
          assert.deepEqual(await immutable(), before);
        },
      );
      await t.test(
        'actual HTTP-produced recovery mail reaches loopback SMTP after rejection without extra issuance',
        async () => {
          let reject = true;
          const received = [];
          smtp = new SMTPServer({
            disabledCommands: ['AUTH', 'STARTTLS'],
            onData(stream, session, callback) {
              const chunks = [];
              stream.on('data', (c) => chunks.push(c));
              stream.on('end', () => {
                if (reject) {
                  const e = new Error('temporary SMTP rejection');
                  e.responseCode = 451;
                  callback(e);
                } else {
                  received.push(Buffer.concat(chunks).toString());
                  callback();
                }
              });
            },
          });
          await new Promise((resolve, reject) => {
            smtp.once('error', reject);
            smtp.listen(0, '127.0.0.1', resolve);
          });
          transport = nodemailer.createTransport({
            host: '127.0.0.1',
            port: smtp.server.address().port,
            secure: false,
            ignoreTLS: true,
          });
          assert.equal((await request('smtp@example.test')).status, 202);
          const l = await link('smtp@example.test'),
            j = (await jobs()).find((j) => j.token_hash === l.token_hash);
          await drain(transport);
          assert.equal(received.length, 0);
          assert.equal(
            (await q('SELECT attempts FROM auth_mail_outbox WHERE id=$1', [j.id])).rows[0].attempts,
            1,
          );
          reject = false;
          await q(
            "UPDATE auth_mail_outbox SET available_at=clock_timestamp()-interval '1 second' WHERE id=$1",
            [j.id],
          );
          await drain(transport);
          assert.equal(received.length, 1);
          assert.ok(received[0].includes(`Message-ID: <${j.id}@tender>`));
          assert.equal(
            (
              await q('SELECT * FROM auth_email_request WHERE scope=$1', [
                'reset:smtp@example.test',
              ])
            ).rowCount,
            1,
          );
          assert.deepEqual(await link('smtp@example.test'), l);
        },
      );
      await t.test(
        'worker suppresses invalid/expired mail and preserves unsupported versions',
        async () => {
          await drain();
          const l = await link('known@example.test');
          const clone = (
            id,
            version,
            hash,
            recipient = 'known@example.test',
            expiry = "clock_timestamp()+interval '30 minutes'",
          ) =>
            q(
              `INSERT INTO auth_mail_outbox (id,version,recipient,url,token_hash,expires_at) VALUES ($1,$2,$3,'https://tender.test/password/reset#test-only',$4,${expiry})`,
              [id, version, recipient, hash],
            );
          const v = (
            await q(
              "SELECT token_hash FROM auth_email_link WHERE email='restricted@example.test' AND purpose='verification'",
            )
          ).rows[0].token_hash;
          await clone('wrong-purpose', 2, v, 'restricted@example.test');
          await clone('wrong-recipient', 2, l.token_hash, 'other@example.test');
          await clone(
            'expired-outbox',
            2,
            l.token_hash,
            'known@example.test',
            "clock_timestamp()-interval '1 second'",
          );
          await clone('unknown-version', 99, l.token_hash);
          const u = await link('unverified@example.test');
          await clone('wrong-owner', 2, u.token_hash, 'unverified@example.test');
          await q(
            "UPDATE auth_email_link SET user_id=(SELECT id FROM auth_user WHERE email='known@example.test') WHERE email='unverified@example.test' AND purpose='password-reset'",
          );
          const r = await link('restricted@example.test');
          await clone('expired-link', 2, r.token_hash, 'restricted@example.test');
          await q(
            "UPDATE auth_email_link SET expires_at=clock_timestamp()-interval '1 second' WHERE email='restricted@example.test' AND purpose='password-reset'",
          );
          await drain({ sendMail: async () => assert.fail('invalid mail sent') });
          for (const id of [
            'wrong-purpose',
            'wrong-recipient',
            'expired-outbox',
            'wrong-owner',
            'expired-link',
          ])
            assert.equal(
              (await q('SELECT url FROM auth_mail_outbox WHERE id=$1', [id])).rows[0].url,
              null,
            );
          assert.ok(
            (await q("SELECT url FROM auth_mail_outbox WHERE id='unknown-version'")).rows[0].url,
          );
          await q(
            "UPDATE auth_email_link SET user_id=(SELECT id FROM auth_user WHERE email='unverified@example.test') WHERE email='unverified@example.test' AND purpose='password-reset'",
          );
          await q("DELETE FROM auth_mail_outbox WHERE id='unknown-version'");
        },
      );
      await t.test(
        'two workers exclude duplicate sends; exhausted and superseded jobs do not send',
        async () => {
          await age('smtp@example.test');
          assert.equal((await request('smtp@example.test')).status, 202);
          const l = await link('smtp@example.test'),
            j = (await jobs()).find((j) => j.token_hash === l.token_hash);
          let announce, release;
          const started = new Promise((resolve) => {
            announce = resolve;
          });
          const gate = new Promise((resolve) => {
            release = resolve;
          });
          const sent = [];
          const first = deliverAuthMail(
            db,
            {
              sendMail: async (message) => {
                sent.push(message);
                announce();
                await gate;
              },
            },
            consoleDelivery.from,
          );
          try {
            await started;
            assert.equal(
              await deliverAuthMail(
                db,
                { sendMail: async () => assert.fail('locked job sent twice') },
                consoleDelivery.from,
              ),
              false,
            );
          } finally {
            release();
            await first;
          }
          assert.equal(sent.length, 1);
          assert.equal(sent[0].messageId, `<${j.id}@tender>`);
          assert.ok(sent[0].text.includes(j.url));
          assert.equal(sent[0].subject, 'درخواست بازیابی رمز عبور تندر');
          await q('UPDATE auth_mail_outbox SET sent_at=NULL,url=$2,attempts=8 WHERE id=$1', [
            j.id,
            j.url,
          ]);
          assert.equal(
            await deliverAuthMail(
              db,
              { sendMail: async () => assert.fail('exhausted job sent') },
              consoleDelivery.from,
            ),
            false,
          );
          await age('smtp@example.test');
          assert.equal((await request('smtp@example.test')).status, 202);
          assert.notEqual((await link('smtp@example.test')).token_hash, l.token_hash);
          await drain();
          assert.equal(
            (await q('SELECT url FROM auth_mail_outbox WHERE id=$1', [j.id])).rows[0].url,
            null,
          );
        },
      );
      await t.test(
        'transport acceptance followed by transaction failure retries unchanged identity without reissuance',
        async () => {
          await age('known@example.test');
          assert.equal((await request('known@example.test')).status, 202);
          const l = await link('known@example.test'),
            j = (await jobs()).find((j) => j.token_hash === l.token_hash);
          const reservations = (await q('SELECT * FROM auth_email_request ORDER BY id')).rows;
          await q(
            `CREATE FUNCTION fail_sent_mark() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.id='${j.id}' AND NEW.sent_at IS NOT NULL THEN RAISE EXCEPTION 'synthetic marking failure'; END IF; RETURN NEW; END $$; CREATE TRIGGER fail_sent_mark BEFORE UPDATE ON auth_mail_outbox FOR EACH ROW EXECUTE FUNCTION fail_sent_mark()`,
          );
          const messages = [];
          const sender = { sendMail: async (message) => messages.push(message) };
          await assert.rejects(deliverAuthMail(db, sender, consoleDelivery.from));
          await q('DROP TRIGGER fail_sent_mark ON auth_mail_outbox');
          assert.equal(
            (await q('SELECT sent_at FROM auth_mail_outbox WHERE id=$1', [j.id])).rows[0].sent_at,
            null,
          );
          await drain(sender);
          assert.equal(messages.length, 2);
          assert.deepEqual(messages[0], messages[1]);
          assert.deepEqual(await link('known@example.test'), l);
          assert.deepEqual(
            (await q('SELECT * FROM auth_email_request ORDER BY id')).rows,
            reservations,
          );
          assert.deepEqual(await immutable(), before);
        },
      );
      await t.test(
        'mixed verification/reset 100th IP race admits one across instances and blocks spoofing',
        async () => {
          const old = await link('known@example.test');
          await q("DELETE FROM auth_email_request WHERE scope LIKE 'ip:%'");
          await q(
            "INSERT INTO auth_email_request (id,scope) SELECT 'mixed-'||i::text,'ip:127.0.0.1' FROM generate_series(1,99) i",
          );
          const results = await Promise.all([
            request('last-unknown@example.test', 0),
            post('verification-requests', { email: 'last-other@example.test' }, 1),
          ]);
          assert.deepEqual(results.map((x) => x.status).sort(), [202, 429]);
          assert.equal(
            (await q("SELECT * FROM auth_email_request WHERE scope='ip:127.0.0.1'")).rowCount,
            100,
          );
          assert.equal(
            (await request('known@example.test', 1, { 'X-Forwarded-For': '203.0.113.99' })).status,
            429,
          );
          assert.deepEqual(await link('known@example.test'), old);
        },
      );
      assert.deepEqual(await immutable(), before);
    } finally {
      transport?.close();
      if (smtp) await new Promise((resolve) => smtp.close(resolve));
      consoleDelivery.transport.close();
      for (const app of apps) await app.close();
      await db.close();
      await admin.pool.query(`DROP SCHEMA ${schema} CASCADE`);
      await admin.close();
      for (const key of keys)
        if (previous[key] === undefined) delete process.env[key];
        else process.env[key] = previous[key];
    }
  },
);
