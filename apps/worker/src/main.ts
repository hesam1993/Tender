import 'dotenv/config';
import { PgBoss } from 'pg-boss';
import { createDatabase } from '@tender/database';
import { createAuthMailDelivery } from './auth-mail-transport.js';
import { deliverAuthMail } from './auth-mail.js';
import { registerSessionCleanup } from './session-cleanup.js';
async function main() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error('DATABASE_URL is required; see apps/worker/.env.example');
  const delivery = createAuthMailDelivery(process.env);
  const boss = new PgBoss({ connectionString });
  boss.on('error', () =>
    console.error('Background queue reported an error. Check database availability.'),
  );
  await boss.start();
  const database = createDatabase(connectionString);
  try {
    await registerSessionCleanup(boss, database);
  } catch {
    await boss.stop();
    await database.close();
    delivery.transport.close();
    throw new Error('Session cleanup registration failed');
  }
  let working: Promise<unknown> | undefined;
  const timer = setInterval(() => {
    if (working) return;
    working = deliverAuthMail(database, delivery.transport, delivery.from)
      .catch(() => {
        console.error('Authentication mail processing failed. Check database availability.');
      })
      .finally(() => {
        working = undefined;
      });
  }, 5000);
  let stopping = false;
  const shutdown = async () => {
    if (stopping) return;
    stopping = true;
    clearInterval(timer);
    await working;
    delivery.transport.close();
    await boss.stop();
    await database.close();
  };
  process.once('SIGINT', () => {
    void shutdown();
  });
  process.once('SIGTERM', () => {
    void shutdown();
  });
  console.info(`Worker connected. Authentication mail outbox polling enabled (${delivery.mode}).`);
}
main().catch(() => {
  console.error('Worker startup failed. Check database and auth-mail transport configuration.');
  process.exitCode = 1;
});
