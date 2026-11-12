import 'dotenv/config';
import { PgBoss } from 'pg-boss';
import { createDatabase } from '@tender/database';
import nodemailer from 'nodemailer';
import { deliverAuthMail } from './auth-mail.js';
async function main() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error('DATABASE_URL is required; see apps/worker/.env.example');
  if (!process.env.SMTP_HOST || !process.env.SMTP_FROM)
    throw new Error('SMTP_HOST and SMTP_FROM are required');
  const boss = new PgBoss({ connectionString });
  boss.on('error', () =>
    console.error('Background queue reported an error. Check database availability.'),
  );
  await boss.start();
  const database = createDatabase(connectionString);
  const transport = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT ?? 25),
    secure: process.env.SMTP_SECURE === 'true',
    connectionTimeout: 10000,
    socketTimeout: 15000,
    greetingTimeout: 10000,
  });
  let working: Promise<unknown> | undefined;
  const timer = setInterval(() => {
    if (working) return;
    working = deliverAuthMail(database, transport, process.env.SMTP_FROM!)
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
    transport.close();
    await database.close();
    await boss.stop();
  };
  process.once('SIGINT', () => {
    void shutdown();
  });
  process.once('SIGTERM', () => {
    void shutdown();
  });
  console.info('Worker connected. Authentication mail outbox polling enabled.');
}
main().catch(() => {
  console.error('Worker startup failed. Check database configuration.');
  process.exitCode = 1;
});
