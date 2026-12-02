import { createDatabase } from '@tender/database';
import type { PgBoss } from 'pg-boss';
import { z } from 'zod';

export const sessionCleanupQueue = 'auth-session-cleanup-v1';
export const sessionCleanupJobSchema = z.object({ version: z.literal(1) }).strict();
export type CleanupEvent = {
  event:
    | 'session-cleanup-started'
    | 'session-cleanup-completed'
    | 'session-cleanup-failed'
    | 'session-cleanup-skipped'
    | 'session-cleanup-deferred';
  day: string;
  deleted: number;
  durationMs: number;
};
export type CleanupLogger = (event: CleanupEvent) => void;
const defaultLogger: CleanupLogger = (event) => console.info(JSON.stringify(event));
export async function runSessionCleanup(
  database: ReturnType<typeof createDatabase>,
  options: {
    batchSize?: number;
    maxBatches?: number;
    signal?: AbortSignal;
    log?: CleanupLogger;
  } = {},
) {
  const batchSize = options.batchSize ?? 250,
    maxBatches = options.maxBatches ?? 100;
  if (
    !Number.isInteger(batchSize) ||
    batchSize < 1 ||
    batchSize > 1000 ||
    !Number.isInteger(maxBatches) ||
    maxBatches < 1 ||
    maxBatches > 1000
  )
    throw new Error('Invalid cleanup batch limits');
  const log = options.log ?? defaultLogger;
  const started = Date.now();
  const client = await database.pool.connect().catch(() => {
    log({ event: 'session-cleanup-failed', day: '', deleted: 0, durationMs: Date.now() - started });
    throw new Error('Session cleanup failed; retry required');
  });
  let locked = false,
    transaction = false,
    day = '',
    key = '',
    deleted = 0,
    recorded = false;
  const emit = (event: CleanupEvent['event']) =>
    log({ event, day, deleted, durationMs: Date.now() - started });
  try {
    const clock = (
      await client.query(
        `SELECT to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD') AS day, current_schema() AS schema`,
      )
    ).rows[0];
    day = clock.day;
    key = `session-cleanup:v1:${clock.schema}`;
    locked = (
      await client.query('SELECT pg_try_advisory_lock(hashtextextended($1,0)) AS locked', [key])
    ).rows[0].locked;
    if (!locked) {
      emit('session-cleanup-deferred');
      throw new Error('Cleanup already running');
    }
    await client.query(
      `INSERT INTO auth_session_cleanup_run(day,cutoff_at,started_at)
      VALUES ($1,clock_timestamp(),clock_timestamp()) ON CONFLICT(day) DO NOTHING`,
      [day],
    );
    const run = (
      await client.query(
        'SELECT cutoff_at::text AS cutoff_at,completed_at FROM auth_session_cleanup_run WHERE day=$1',
        [day],
      )
    ).rows[0];
    if (run.completed_at) {
      emit('session-cleanup-skipped');
      return { day, deleted: 0, skipped: true };
    }
    await client.query(
      `UPDATE auth_session_cleanup_run SET status='running',attempts=attempts+1,started_at=clock_timestamp() WHERE day=$1`,
      [day],
    );
    recorded = true;
    emit('session-cleanup-started');
    for (let batch = 0; batch < maxBatches; batch++) {
      options.signal?.throwIfAborted();
      await client.query('BEGIN');
      transaction = true;
      await client.query("SET LOCAL lock_timeout='2s'; SET LOCAL statement_timeout='10s'");
      const result = await client.query(
        `WITH candidates AS (
        SELECT id FROM auth_session WHERE expires_at<=$1 OR revoked_at<=$1
        ORDER BY id LIMIT $2 FOR UPDATE SKIP LOCKED
      ) DELETE FROM auth_session AS s USING candidates AS c WHERE s.id=c.id
        AND (s.expires_at<=$1 OR s.revoked_at<=$1) RETURNING s.id`,
        [run.cutoff_at, batchSize],
      );
      const count = result.rowCount ?? 0;
      await client.query(
        'UPDATE auth_session_cleanup_run SET deleted_count=deleted_count+$2 WHERE day=$1',
        [day, count],
      );
      await client.query('COMMIT');
      transaction = false;
      deleted += count;
      if (count === 0) {
        const remaining = (
          await client.query(
            'SELECT EXISTS(SELECT 1 FROM auth_session WHERE expires_at<=$1 OR revoked_at<=$1) AS remaining',
            [run.cutoff_at],
          )
        ).rows[0].remaining;
        if (remaining) throw new Error('Eligible cleanup rows are locked');
        await client.query(
          `UPDATE auth_session_cleanup_run SET status='completed',completed_at=clock_timestamp(),duration_ms=$2 WHERE day=$1`,
          [day, Date.now() - started],
        );
        emit('session-cleanup-completed');
        return { day, deleted, skipped: false };
      }
    }
    throw new Error('Cleanup batch budget exhausted');
  } catch {
    if (transaction) await client.query('ROLLBACK').catch(() => {});
    if (recorded)
      await client
        .query(
          `UPDATE auth_session_cleanup_run SET status='failed',failed_at=clock_timestamp(),duration_ms=$2 WHERE day=$1`,
          [day, Date.now() - started],
        )
        .catch(() => {});
    emit('session-cleanup-failed');
    // Queue failure output must never include SQL parameters, session tokens or DB exception details.
    throw new Error('Session cleanup failed; retry required');
  } finally {
    let discard = false;
    if (locked)
      try {
        await client.query('SELECT pg_advisory_unlock(hashtextextended($1,0))', [key]);
      } catch {
        discard = true;
      }
    client.release(discard);
  }
}
export async function enqueueSessionCleanup(
  boss: PgBoss,
  database: ReturnType<typeof createDatabase>,
) {
  const done = (
    await database.pool.query(
      `SELECT 1 FROM auth_session_cleanup_run WHERE day=to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD') AND completed_at IS NOT NULL`,
    )
  ).rowCount;
  if (done) return null;
  return boss.send(sessionCleanupQueue, { version: 1 }, { singletonKey: 'daily' });
}
export async function configureSessionCleanup(boss: PgBoss) {
  await boss.createQueue(sessionCleanupQueue, {
    policy: 'exclusive',
    retryLimit: 12,
    retryDelay: 30,
    retryBackoff: true,
    retryDelayMax: 3600,
    expireInSeconds: 300,
  });
  await boss.schedule(
    sessionCleanupQueue,
    '0 0 * * *',
    { version: 1 },
    { tz: 'UTC', missed: 'once', singletonKey: 'daily' },
  );
}
export async function registerSessionCleanup(
  boss: PgBoss,
  database: ReturnType<typeof createDatabase>,
  options: { log?: CleanupLogger; pollingIntervalSeconds?: number } = {},
) {
  await configureSessionCleanup(boss);
  await boss.work<unknown>(
    sessionCleanupQueue,
    { batchSize: 1, pollingIntervalSeconds: options.pollingIntervalSeconds ?? 5 },
    async (jobs) => {
      for (const job of jobs) {
        if (!sessionCleanupJobSchema.safeParse(job.data).success)
          throw new Error('Unsupported session cleanup job version');
        await runSessionCleanup(database, {
          signal: job.signal,
          ...(options.log ? { log: options.log } : {}),
        });
      }
    },
  );
  // Idempotent startup catch-up covers downtime without creating historical backfill sweeps.
  await enqueueSessionCleanup(boss, database);
}
