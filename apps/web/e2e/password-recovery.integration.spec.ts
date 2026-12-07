import { test, expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { createDatabase } from '../../../packages/database/dist/index.js';
import { deliverAuthMail } from '../../worker/dist/auth-mail.js';
import { createAuthMailDelivery } from '../../worker/dist/auth-mail-transport.js';
import { messages } from '../src/locales/fa-IR';
const actor = 'browser-session@example.test',
  other = 'browser-other@example.test';
const button = messages.requestRecoveryEmail;
async function database() {
  if (!process.env.TEST_DATABASE_URL || !process.env.TENDER_E2E_SCHEMA_FILE)
    throw new Error('Isolated database required');
  const { schema } = JSON.parse(await readFile(process.env.TENDER_E2E_SCHEMA_FILE, 'utf8'));
  if (!/^signin_e2e_[a-f0-9]{32}$/.test(schema)) throw new Error('Unsafe schema');
  const url = new URL(process.env.TEST_DATABASE_URL);
  url.searchParams.set('options', `-csearch_path=${schema}`);
  return createDatabase(url.toString());
}
async function login(page: Page) {
  await page.goto('/signin');
  await page.getByLabel('ایمیل', { exact: true }).fill(actor);
  await page.getByLabel('رمز عبور', { exact: true }).fill('Abcdef1!');
  await page.getByRole('button', { name: 'ورود', exact: true }).click();
  await expect(page).toHaveURL('/account');
  await expect(page.getByText(actor, { exact: true })).toBeVisible();
}
async function snapshot(db: ReturnType<typeof createDatabase>) {
  return Promise.all(
    ['auth_user', 'auth_account', 'auth_session', 'auth_logout_binding'].map(
      async (table) => (await db.pool.query(`SELECT * FROM ${table} ORDER BY 1,2`)).rows,
    ),
  );
}
test.beforeEach(async () => {
  test.skip(!process.env.TEST_DATABASE_URL, 'Requires isolated real API fixture');
  const db = await database();
  try {
    await db.pool.query('TRUNCATE auth_email_request,auth_signin_attempt,auth_signin_cooldown');
  } finally {
    await db.close();
  }
});

test('real request reaches durable worker mail, opens safely and preserves the signed-in actor', async ({
  page,
  context,
}) => {
  await login(page);
  const db = await database();
  const logs: string[] = [];
  const delivery = createAuthMailDelivery(
    { NODE_ENV: 'development', AUTH_MAIL_TRANSPORT: 'console' },
    (s: string) => logs.push(s),
  );
  try {
    const before = await snapshot(db),
      cookies = await context.cookies();
    await page.goto('/password/reset');
    await page.getByLabel('ایمیل', { exact: true }).fill(other);
    const res = page.waitForResponse((r) =>
      r.url().endsWith('/api/v1/auth/password-recovery-requests'),
    );
    await page.getByRole('button', { name: button }).click();
    expect((await res).status()).toBe(202);
    await expect(page.getByText(messages.recoveryAccepted, { exact: true })).toBeVisible();
    while (await deliverAuthMail(db, delivery.transport, delivery.from)) {
      /* actual persisted jobs */
    }
    const mail = logs.find((s) => s.includes(`To: ${other}\n`) && s.includes('/password/reset#'));
    expect(mail).toBeTruthy();
    const url = mail!.match(/http:\/\/[^\s]+\/password\/reset#[A-Za-z0-9_-]{43}/)![0];
    const token = new URL(url).hash.slice(1);
    const link = (
      await db.pool.query(
        "SELECT * FROM auth_email_link WHERE email=$1 AND purpose='password-reset'",
        [other],
      )
    ).rows[0];
    const requests: string[] = [];
    page.on('request', (r) => requests.push(r.url() + ' ' + (r.postData() ?? '')));
    await page.goto(url);
    await expect(page.getByRole('heading', { name: 'انتخاب رمز عبور تازه' })).toBeVisible();
    await expect(page).toHaveURL('/password/reset');
    await expect(page.locator('input[type=password]')).toHaveCount(2);
    await page.reload();
    expect(await snapshot(db)).toEqual(before);
    expect(
      (
        await db.pool.query(
          "SELECT * FROM auth_email_link WHERE email=$1 AND purpose='password-reset'",
          [other],
        )
      ).rows[0],
    ).toEqual(link);
    expect((await context.cookies()).filter((c) => c.name.endsWith('session_token'))).toEqual(
      cookies.filter((c) => c.name.endsWith('session_token')),
    );
    expect(requests.filter((r) => r.includes(token))).toHaveLength(1);
    expect(requests.find((r) => r.includes(token))).toContain(
      '/api/v1/auth/password-reset-checks ',
    );
    expect(
      await page.evaluate(() =>
        JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage)]),
      ),
    ).not.toContain(token);
    expect((await page.request.get('/api/v1/auth/current-session')).status()).toBe(200);
    await page.getByRole('link', { name: 'ورود', exact: true }).click();
    await expect(page).toHaveURL('/signin');
  } finally {
    delivery.transport.close();
    await db.close();
  }
});

test('real known and unknown requests display identical result and authoritative resend waits', async ({
  page,
}) => {
  let known = '';
  const db = await database();
  try {
    for (const email of [actor, 'unknown-browser@example.test']) {
      await page.goto('/password/reset');
      await page.getByLabel(messages.email, { exact: true }).fill(email);
      await page.getByRole('button', { name: button }).click();
      await expect(page.getByText(messages.recoveryAccepted, { exact: true })).toBeVisible();
      await expect(page.getByText(email, { exact: true })).toHaveCount(0);
      const result = await page.getByRole('main').innerText();
      if (!known) known = result;
      else expect(result).toBe(known);
      await page.getByRole('button', { name: messages.editOrRetryRecovery }).click();
      await expect(page.getByRole('button', { name: button })).toBeDisabled();
      await page.reload();
      await expect(page.getByLabel(messages.email, { exact: true })).toBeEmpty();
      await page.getByLabel(messages.email, { exact: true }).fill(email);
      await page.getByRole('button', { name: button }).click();
      await expect(page.getByRole('status')).toContainText(messages.requestLimited);
      await expect(page.getByRole('button', { name: button })).toBeDisabled();
    }
    expect(
      (
        await db.pool.query(
          "SELECT * FROM auth_email_link WHERE email='unknown-browser@example.test'",
        )
      ).rowCount,
    ).toBe(0);
  } finally {
    await db.close();
  }
});

test('public recovery works during pending logout without unlocking or clearing its intent', async ({
  page,
}) => {
  await login(page);
  await page.route('**/api/v1/auth/sign-out', (route) => route.abort('failed'));
  await page.getByRole('button', { name: 'خروج از حساب', exact: true }).click();
  await expect(page.getByText(/خروج از سرور در انتظار اتصال است/)).toBeVisible();
  const intents = () =>
    page.evaluate(() =>
      Object.entries(localStorage).filter(([k]) => k.startsWith('tender.signout.pending.')),
    );
  const before = await intents();
  expect(before.length).toBe(1);
  const db = await database();
  try {
    const state = await snapshot(db);
    await page.goto('/password/reset#' + 'A'.repeat(43));
    await expect(page).toHaveURL('/password/reset');
    await expect(page.getByRole('status')).toContainText('این پیوند معتبر نیست');
    await page.getByRole('button', { name: button, exact: true }).click();
    await page.getByLabel('ایمیل', { exact: true }).fill(other);
    await page.getByRole('button', { name: button }).click();
    await expect(page.getByText(messages.recoveryAccepted, { exact: true })).toBeVisible();
    expect(await intents()).toEqual(before);
    expect(await snapshot(db)).toEqual(state);
    await page.getByRole('link', { name: messages.recoveryReturnToSignin, exact: true }).click();
    await expect(page.getByText(/خروج از سرور در انتظار اتصال است/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'ورود', exact: true })).toBeDisabled();
  } finally {
    await db.close();
  }
});
