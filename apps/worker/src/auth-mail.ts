import { createDatabase } from '@tender/database';
import type { AuthMailTransport } from './auth-mail-transport.js';

// Version 1 outbox payload remains supported for at least the 30-day client/rollback window.
export async function deliverAuthMail(
  database: ReturnType<typeof createDatabase>,
  transport: Pick<AuthMailTransport, 'sendMail'>,
  from: string,
) {
  const client = await database.pool.connect();
  try {
    // Clear stale secret URLs; issuance never depends on transport success.
    await client.query(`UPDATE auth_mail_outbox o SET url = NULL WHERE version = 1 AND url IS NOT NULL AND
      (expires_at <= clock_timestamp() OR NOT EXISTS (SELECT 1 FROM auth_email_link l WHERE l.token_hash = o.token_hash))`);
    await client.query('BEGIN');
    const result = await client.query<{
      id: string;
      recipient: string;
      url: string;
      attempts: number;
    }>(`
      SELECT o.id, o.recipient, o.url, o.attempts FROM auth_mail_outbox o
      JOIN auth_email_link l ON l.token_hash = o.token_hash AND l.purpose = 'verification'
      WHERE o.version = 1 AND o.sent_at IS NULL AND o.attempts < 8 AND o.url IS NOT NULL
        AND o.available_at <= clock_timestamp() AND o.expires_at > clock_timestamp()
      ORDER BY o.created_at FOR UPDATE OF o SKIP LOCKED LIMIT 1`);
    const mail = result.rows[0];
    if (mail) {
      try {
        await transport.sendMail({
          from,
          to: mail.recipient,
          subject: 'تأیید ایمیل تندر',
          messageId: `<${mail.id}@tender>`,
          text: `برای تأیید ایمیل خود در تندر، این پیوند را باز کنید:\n${mail.url}\nاین پیوند تا ۲۴ ساعت پس از صدور معتبر است. فقط جدیدترین پیوند معتبر است؛ ایمیل قبلی ممکن است دیرتر برسد. اگر درخواست نداده‌اید، این پیام را نادیده بگیرید.`,
        });
        await client.query(
          'UPDATE auth_mail_outbox SET sent_at = clock_timestamp(), url = NULL, updated_at = clock_timestamp() WHERE id = $1',
          [mail.id],
        );
      } catch {
        await client.query(
          `UPDATE auth_mail_outbox SET attempts = attempts + 1,
          available_at = clock_timestamp() + $2 * interval '1 second', updated_at = clock_timestamp() WHERE id = $1`,
          [mail.id, Math.min(3600, 30 * 2 ** mail.attempts)],
        );
        console.error('Authentication mail delivery failed; bounded retry scheduled.');
      }
    }
    await client.query('COMMIT');
    return Boolean(mail);
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
