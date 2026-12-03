import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createDatabase } from '../../../packages/database/dist/index.js';

const origin = 'http://127.0.0.1:3000';
const profilePath = '/api/v1/profile';

test('verified players can save a name, resolve stale edits, and recover interrupted saves', async ({
  page,
}) => {
  const databaseUrl = process.env.TEST_DATABASE_URL;
  const schemaFile = process.env.TENDER_E2E_SCHEMA_FILE;
  test.skip(!databaseUrl, 'Requires isolated real API fixture');
  if (!databaseUrl || !schemaFile) throw new Error('Isolated database required');
  const { schema } = JSON.parse(await readFile(schemaFile, 'utf8'));
  if (!/^signin_e2e_[a-f0-9]{32}$/.test(schema)) throw new Error('Unsafe schema');
  const url = new URL(databaseUrl);
  url.searchParams.set('options', `-csearch_path=${schema}`);
  const db = createDatabase(url.toString());
  const email = `profile-browser-${randomUUID()}@example.test`;
  try {
    await db.pool.query('TRUNCATE auth_signin_attempt,auth_signin_cooldown,auth_email_request');
    const signup = await page.request.post('/api/v1/auth/sign-up', {
      headers: { Origin: origin },
      data: { email, password: 'Abcdef1!' },
    });
    expect(signup.status()).toBe(202);
    const job = (
      await db.pool.query('SELECT url FROM auth_mail_outbox WHERE recipient=$1', [email])
    ).rows[0];
    const verify = await page.request.post('/api/v1/auth/verify-email', {
      headers: { Origin: origin },
      data: { token: new URL(job.url).hash.slice(1) },
    });
    expect(verify.status()).toBe(202);
  } finally {
    await db.close();
  }

  await page.goto('/signin');
  await page.getByLabel('ایمیل', { exact: true }).fill(email);
  await page.getByLabel('رمز عبور', { exact: true }).fill('Abcdef1!');
  await page.getByRole('button', { name: 'ورود', exact: true }).click();
  await expect(page).toHaveURL('/account');
  const editor = page.getByRole('region', { name: 'هویت بازیکن' });
  const input = editor.getByRole('textbox', { name: 'نام نمایشی', exact: true });
  const save = editor.getByRole('button', { name: 'ذخیرهٔ نام' });
  const saved = editor.getByText('نام نمایشی ذخیره شد.', { exact: true });
  await expect(editor.getByRole('img', { name: 'نمایهٔ پیش‌فرض' })).toBeVisible();
  await input.fill('۱۲۳');
  await save.click();
  await expect(input).toHaveAttribute('aria-invalid', 'true');
  await expect(input).toHaveValue('۱۲۳');
  await input.fill('  علی‌رضا  ');
  await save.click();
  await expect(saved).toBeVisible();
  await page.reload();
  await expect(input).toHaveValue('علی‌رضا');

  const { session } = await (await page.request.get('/api/v1/auth/current-session')).json();
  const otherSave = async (version: number, displayName: string) => {
    const response = await page.request.patch(profilePath, {
      headers: { Origin: origin, 'X-Tender-Session-Id': session.id },
      data: { version, displayName },
    });
    expect(response.status()).toBe(200);
  };
  await input.fill('Sara');
  await otherSave(1, 'سارا');
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(input).toHaveValue('Sara');
  await save.click();
  await expect(editor.getByText('سارا', { exact: true })).toBeVisible();
  await expect(input).toHaveValue('Sara');

  await otherSave(2, 'سارا احمدی');
  const replace = editor.getByRole('button', { name: 'ذخیرهٔ نام واردشده' });
  await replace.click();
  await expect(editor.getByText('سارا احمدی', { exact: true })).toBeVisible();
  await editor.getByRole('button', { name: 'استفاده از نام ذخیره‌شده' }).click();
  await expect(input).toHaveValue('سارا احمدی');

  await input.fill('Sara');
  await page.route(
    '**/api/v1/profile',
    async (route) => {
      expect((await route.fetch()).status()).toBe(200);
      await route.abort();
    },
    { times: 1 },
  );
  await save.click();
  await expect(saved).toBeVisible();

  await input.fill('Sara-2');
  await page.route('**/api/v1/profile', (route) => route.abort());
  await save.click();
  await expect(editor.getByText('ذخیره شدن نام تأیید نشد. نام واردشده حفظ شده است.')).toBeVisible();
  await expect(input).toHaveValue('Sara-2');
  await page.unrouteAll();
  await save.click();
  await expect(saved).toBeVisible();
  await page.reload();
  await expect(input).toHaveValue('Sara-2');
});
