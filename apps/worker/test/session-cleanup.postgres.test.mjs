import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { PgBoss } from 'pg-boss';
import { createDatabase } from '@tender/database';
import { migrateTestSchema } from '../../../scripts/test-migrations.mjs';
import {
  runSessionCleanup,
  configureSessionCleanup,
  registerSessionCleanup,
  enqueueSessionCleanup,
  sessionCleanupQueue,
} from '../dist/session-cleanup.js';

test(
  'real daily session cleanup, bounded retries, queue durability and redacted diagnostics',
  { skip: !process.env.TEST_DATABASE_URL, timeout: 60000 },
  async (t) => {
    const schema = `cleanup_${randomUUID().replaceAll('-', '')}`,
      queueSchema = `cleanup_boss_${randomUUID().replaceAll('-', '')}`;
    const admin = createDatabase(process.env.TEST_DATABASE_URL);
    await admin.pool.query(`CREATE SCHEMA ${schema}`);
    const url = new URL(process.env.TEST_DATABASE_URL);
    url.searchParams.set('options', `-csearch_path=${schema}`);
    const db = createDatabase(url.toString());
    const query = (sql, args) => db.pool.query(sql, args);
    const events = [];
    const log = (event) => events.push(event);
    const bosses = [];
    const boss = () => {
      const b = new PgBoss({
        connectionString: url.toString(),
        schema: queueSchema,
        cronMonitorIntervalSeconds: 1,
        superviseIntervalSeconds: 1,
      });
      b.on('error', () => {});
      bosses.push(b);
      return b;
    };
    const reset = () => query('TRUNCATE auth_session,auth_session_cleanup_run');
    async function insert(id, expiry = '1 day', revoked = false) {
      await query(
        `INSERT INTO auth_session(id,token,user_id,expires_at,revoked_at) VALUES($1,$2,'owner',clock_timestamp()+$3::interval,CASE WHEN $4 THEN clock_timestamp() ELSE NULL END)`,
        [id, `test-only-${id}`, expiry, revoked],
      );
    }
    async function waitFor(check) {
      const deadline = Date.now() + 15000;
      while (Date.now() < deadline) {
        const value = await check();
        if (value) return value;
        await delay(50);
      }
      assert.fail('Timed out waiting for the real queue/database result');
    }
    try {
      await migrateTestSchema(db, schema);
      await query(
        "INSERT INTO auth_user(id,name,email,email_verified) VALUES('owner','','cleanup@example.test',true)",
      );
      await t.test(
        'deletes only expired/revoked rows in batches, preserves active sessions and logout bindings',
        async () => {
          await reset();
          await insert('expired', '-1 second');
          await insert('revoked', '1 day', true);
          await insert('valid', '30 days');
          await query(
            "INSERT INTO auth_logout_binding VALUES('installation','expired','owner',clock_timestamp()+interval '1 day')",
          );
          const before = (await query("SELECT * FROM auth_session WHERE id='valid'")).rows[0];
          const result = await runSessionCleanup(db, { batchSize: 1, log });
          assert.equal(result.deleted, 2);
          assert.deepEqual((await query('SELECT * FROM auth_session')).rows, [before]);
          assert.equal((await query('SELECT * FROM auth_logout_binding')).rowCount, 1);
          const row = (await query('SELECT * FROM auth_session_cleanup_run')).rows[0];
          assert.equal(row.status, 'completed');
          assert.equal(row.deleted_count, 2);
          assert.equal(row.attempts, 1);
          await insert('later-revocation', '1 day', true);
          assert.equal((await runSessionCleanup(db, { log })).skipped, true);
          assert.equal(
            (await query("SELECT * FROM auth_session WHERE id='later-revocation'")).rowCount,
            1,
          );
        },
      );
      await t.test(
        'locked eligible rows leave an incomplete visible run; renewal that wins is preserved on retry',
        async () => {
          await reset();
          await insert('locked', '-1 second');
          const client = await db.pool.connect();
          try {
            await client.query('BEGIN');
            await client.query("SELECT id FROM auth_session WHERE id='locked' FOR UPDATE");
            await assert.rejects(runSessionCleanup(db, { log }), /retry required/);
            assert.equal(
              (await query('SELECT status FROM auth_session_cleanup_run')).rows[0].status,
              'failed',
            );
            // Simulate the competing row update under its actual lock; retry must re-evaluate the predicate.
            await client.query(
              "UPDATE auth_session SET expires_at=clock_timestamp()+interval '30 days',updated_at=clock_timestamp() WHERE id='locked'",
            );
            await client.query('COMMIT');
          } finally {
            await client.query('ROLLBACK');
            client.release();
          }
          assert.equal((await runSessionCleanup(db, { log })).deleted, 0);
          assert.equal((await query('SELECT * FROM auth_session')).rowCount, 1);
          assert.equal(
            (await query('SELECT attempts FROM auth_session_cleanup_run')).rows[0].attempts,
            2,
          );
        },
      );
      await t.test(
        'bounded partial sweeps resume without double counting or declaring completion',
        async () => {
          await reset();
          for (let i = 0; i < 3; i++) await insert(`partial-${i}`, '-1 second');
          await assert.rejects(
            runSessionCleanup(db, { batchSize: 1, maxBatches: 1, log }),
            /retry required/,
          );
          assert.equal(
            (await query('SELECT status,deleted_count FROM auth_session_cleanup_run')).rows[0]
              .deleted_count,
            1,
          );
          assert.equal((await runSessionCleanup(db, { batchSize: 1, log })).deleted, 2);
          const row = (await query('SELECT * FROM auth_session_cleanup_run')).rows[0];
          assert.equal(row.status, 'completed');
          assert.equal(row.deleted_count, 3);
        },
      );
      await t.test(
        'deletion failure rolls back its batch and retries without removing active sessions',
        async () => {
          await reset();
          await insert('failure', '-1 second');
          await insert('active');
          await query(`CREATE FUNCTION reject_cleanup() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic secret database failure'; END $$;
        CREATE TRIGGER reject_cleanup BEFORE DELETE ON auth_session FOR EACH ROW EXECUTE FUNCTION reject_cleanup()`);
          await assert.rejects(runSessionCleanup(db, { log }), (error) => {
            assert.equal(error.message.includes('secret'), false);
            return true;
          });
          assert.equal((await query('SELECT * FROM auth_session')).rowCount, 2);
          assert.equal(
            (await query('SELECT deleted_count FROM auth_session_cleanup_run')).rows[0]
              .deleted_count,
            0,
          );
          await query('DROP TRIGGER reject_cleanup ON auth_session');
          assert.equal((await runSessionCleanup(db, { log })).deleted, 1);
        },
      );
      await t.test(
        'multiple independent clients complete one UTC-day sweep; cancellation remains retryable',
        async () => {
          await reset();
          await insert('cancel', '-1 second');
          const controller = new AbortController();
          controller.abort();
          await assert.rejects(
            runSessionCleanup(db, { signal: controller.signal, log }),
            /retry required/,
          );
          const results = await Promise.allSettled(
            Array.from({ length: 5 }, () => runSessionCleanup(db, { log })),
          );
          assert.equal(
            results.filter((r) => r.status === 'fulfilled' && !r.value.skipped).length,
            1,
          );
          assert.equal((await query('SELECT * FROM auth_session_cleanup_run')).rowCount, 1);
          assert.equal((await query('SELECT * FROM auth_session')).rowCount, 0);
        },
      );
      await t.test(
        'registered real daily cron catches a missed occurrence and executes the actual worker handler',
        async () => {
          await reset();
          await insert('cron-expired', '-1 second');
          const first = boss();
          await first.start();
          await configureSessionCleanup(first);
          const [schedule] = await first.getSchedules(sessionCleanupQueue);
          assert.equal(schedule.cron, '0 0 * * *');
          assert.equal(schedule.timezone, 'UTC');
          assert.equal(schedule.options.missed, 'once');
          assert.deepEqual(schedule.data, { version: 1 });
          // Backdate the dispatch cursor too: the missed occurrence must be newer than the last sent slot.
          // Only isolated queue metadata simulates downtime; no production clock or auth policy changes.
          await admin.pool.query(
            `UPDATE ${queueSchema}.schedule SET created_on=clock_timestamp()-interval '3 days',updated_on=clock_timestamp()-interval '3 days',sent_on=clock_timestamp()-interval '3 days'; UPDATE ${queueSchema}.version SET cron_on=clock_timestamp()-interval '2 days'`,
          );
          const scheduled = await waitFor(async () => {
            const [s] = await first.getSchedules(sessionCleanupQueue);
            return s.lastJobId;
          });
          await registerSessionCleanup(first, db, { log, pollingIntervalSeconds: 0.5 });
          await waitFor(
            async () =>
              (await query("SELECT 1 FROM auth_session_cleanup_run WHERE status='completed'"))
                .rowCount,
          );
          await waitFor(
            async () =>
              (await first.getJobById(sessionCleanupQueue, scheduled))?.state === 'completed',
          );
          assert.equal((await query('SELECT * FROM auth_session')).rowCount, 0);
          const second = boss();
          await second.start();
          await registerSessionCleanup(second, db, { log, pollingIntervalSeconds: 0.5 });
          assert.equal(await enqueueSessionCleanup(second, db), null);
          assert.equal(
            (await query('SELECT attempts FROM auth_session_cleanup_run')).rows[0].attempts,
            1,
          );
          await first.stop();
          await second.stop();
          const restarted = boss();
          await restarted.start();
          await registerSessionCleanup(restarted, db, { log, pollingIntervalSeconds: 0.5 });
          assert.equal(await enqueueSessionCleanup(restarted, db), null);
          assert.equal((await restarted.getSchedules(sessionCleanupQueue)).length, 1);
          await restarted.stop();
        },
      );
      await t.test(
        'actual queue failure becomes retry, later succeeds and reports only safe diagnostic fields',
        async () => {
          await reset();
          await insert('queue-retry', '-1 second');
          const b = boss();
          await b.start();
          await configureSessionCleanup(b);
          await b.updateQueue(sessionCleanupQueue, { retryDelay: 0, retryBackoff: false });
          const id = await b.send(sessionCleanupQueue, { version: 1 }, { singletonKey: 'daily' });
          const lock = await db.pool.connect();
          try {
            await lock.query('BEGIN');
            await lock.query("SELECT id FROM auth_session WHERE id='queue-retry' FOR UPDATE");
            await registerSessionCleanup(b, db, { log, pollingIntervalSeconds: 0.5 });
            await waitFor(
              async () => (await b.getJobById(sessionCleanupQueue, id))?.state === 'retry',
            );
            await b.stop();
            await lock.query('COMMIT');
          } finally {
            await lock.query('ROLLBACK');
            lock.release();
          }
          const recovered = boss();
          await recovered.start();
          await registerSessionCleanup(recovered, db, { log, pollingIntervalSeconds: 0.5 });
          await waitFor(
            async () =>
              (await recovered.getJobById(sessionCleanupQueue, id))?.state === 'completed',
          );
          assert.equal(
            (await query('SELECT attempts FROM auth_session_cleanup_run')).rows[0].attempts,
            2,
          );
          assert.ok(events.some((event) => event.event === 'session-cleanup-failed'));
          for (const event of events)
            assert.deepEqual(Object.keys(event).sort(), ['day', 'deleted', 'durationMs', 'event']);
          assert.equal(JSON.stringify(events).includes('cleanup@example.test'), false);
          assert.equal(JSON.stringify(events).includes('test-only-'), false);
          await recovered.stop();
        },
      );
    } finally {
      for (const b of bosses) await b.stop().catch(() => {});
      await db.close();
      await admin.pool.query(
        `DROP SCHEMA IF EXISTS ${queueSchema} CASCADE; DROP SCHEMA ${schema} CASCADE`,
      );
      await admin.close();
    }
  },
);
