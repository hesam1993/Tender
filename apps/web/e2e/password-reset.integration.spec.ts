import { test, expect, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createDatabase } from '../../../packages/database/dist/index.js';
import { deliverAuthMail } from '../../worker/dist/auth-mail.js';
import { messages } from '../src/locales/fa-IR';
async function database() {
  if (!process.env.TEST_DATABASE_URL || !process.env.TENDER_E2E_SCHEMA_FILE)
    throw new Error('Isolated database required');
  const { schema } = JSON.parse(await readFile(process.env.TENDER_E2E_SCHEMA_FILE, 'utf8'));
  if (!/^signin_e2e_[a-f0-9]{32}$/.test(schema)) throw new Error('Unsafe schema');
  const url = new URL(process.env.TEST_DATABASE_URL);
  url.searchParams.set('options', `-csearch_path=${schema}`);
  return createDatabase(url.toString());
}
const post = (path: string, body: unknown, cookie = '') =>
  fetch(`http://127.0.0.1:3001/api/v1/auth/${path}`, {
    method: 'POST',
    headers: {
      Origin: 'http://127.0.0.1:3000',
      'Content-Type': 'application/json',
      Cookie: cookie,
    },
    body: JSON.stringify(body),
  });
const cookie = (r: Response) =>
  r.headers
    .getSetCookie()
    .map((s) => s.split(';')[0])
    .join('; ');
async function actor(db: ReturnType<typeof createDatabase>) {
  const email = `reset-e2e-${randomUUID()}@example.test`;
  expect((await post('sign-up', { email, password: 'Abcdef1!' })).status).toBe(202);
  await db.pool.query('UPDATE auth_user SET email_verified=true WHERE email=$1', [email]);
  const login = await post('sign-in', { email, password: 'Abcdef1!' });
  expect(login.status).toBe(200);
  return { email, cookie: cookie(login) };
}
async function login(page: Page, email: string, password = 'Abcdef1!') {
  await page.goto('/signin');
  await page.getByLabel('ایمیل', { exact: true }).fill(email);
  await page.getByLabel('رمز عبور', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'ورود', exact: true }).click();
  await expect(page).toHaveURL('/account');
  await expect(page.getByText(email, { exact: true })).toBeVisible();
}
async function recovery(page: Page, db: ReturnType<typeof createDatabase>, email: string) {
  await page.goto('/password/reset');
  await page.getByLabel(messages.email, { exact: true }).fill(email);
  await page.getByRole('button', { name: messages.requestRecoveryEmail, exact: true }).click();
  await expect(page.getByText(messages.recoveryAccepted, { exact: true })).toBeVisible();
  const mail: { to: string; text: string }[] = [];
  while (
    await deliverAuthMail(
      db,
      { sendMail: async (m: { to: string; text: string }) => mail.push(m) },
      'auth@tender.test',
    )
  ) {
    /* finite persisted jobs */
  }
  const sent = mail.find((m) => m.to === email && m.text.includes('/password/reset#'));
  expect(Boolean(sent)).toBe(true);
  return sent!.text.match(/http:\/\/127\.0\.0\.1:3000\/password\/reset#[A-Za-z0-9_-]{43}/)![0];
}
async function reset(page: Page) {
  await expect(page.getByLabel('رمز عبور تازه', { exact: true })).toBeVisible();
  await page.getByLabel('رمز عبور تازه', { exact: true }).fill('Newpass2!');
  await page.getByLabel('تکرار رمز عبور تازه', { exact: true }).fill('Newpass2!');
  await page.getByRole('button', { name: 'ذخیرهٔ رمز عبور تازه', exact: true }).click();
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
for (const owner of ['logged-out', 'same-account', 'other-account'] as const) {
  test(`actual worker recovery reset and explicit real sign-in from ${owner}`, async ({
    page,
    context,
  }) => {
    const db = await database();
    const browserErrors: string[] = [];
    page.on('pageerror', (error) => browserErrors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error') browserErrors.push(message.text());
    });
    try {
      const a = await actor(db),
        b = await actor(db);
      if (owner !== 'logged-out') await login(page, owner === 'same-account' ? a.email : b.email);
      const beforeCookies = (await context.cookies()).filter((c) =>
        c.name.endsWith('session_token'),
      );
      const url = await recovery(page, db, a.email);
      const initial = (
        await db.pool.query(
          'SELECT * FROM auth_session WHERE user_id=(SELECT id FROM auth_user WHERE email=$1)',
          [a.email],
        )
      ).rows;
      await page.goto(url);
      await expect(page).toHaveURL('/password/reset');
      await expect(page.getByLabel('رمز عبور تازه', { exact: true })).toBeVisible();
      expect(
        (
          await db.pool.query(
            'SELECT * FROM auth_session WHERE user_id=(SELECT id FROM auth_user WHERE email=$1)',
            [a.email],
          )
        ).rows,
      ).toEqual(initial);
      await reset(page);
      await expect(page.getByRole('status')).toContainText('رمز عبور تغییر کرد');
      expect(
        (
          await fetch('http://127.0.0.1:3001/api/v1/auth/current-session', {
            headers: { Cookie: a.cookie },
          })
        ).status,
      ).toBe(401);
      expect((await post('sign-in', { email: a.email, password: 'Abcdef1!' })).status).toBe(401);
      expect(
        (
          await fetch('http://127.0.0.1:3001/api/v1/auth/current-session', {
            headers: { Cookie: b.cookie },
          })
        ).status,
      ).toBe(200);
      const afterCookies = (await context.cookies()).filter((c) =>
        c.name.endsWith('session_token'),
      );
      if (owner === 'other-account') expect(afterCookies).toEqual(beforeCookies);
      else expect(afterCookies).toHaveLength(0);
      expect(
        (
          await db.pool.query(
            'SELECT * FROM auth_session WHERE user_id=(SELECT id FROM auth_user WHERE email=$1) AND revoked_at IS NULL',
            [a.email],
          )
        ).rowCount,
      ).toBe(0);
      await login(page, a.email, 'Newpass2!');
      expect(browserErrors).toEqual([]);
    } finally {
      await db.close();
    }
  });
}
test('lost response after real commit reports uncertainty; used proof offers real fresh recovery', async ({
  page,
}) => {
  const db = await database();
  try {
    const a = await actor(db);
    const url = await recovery(page, db, a.email);
    await page.goto(url);
    await page.route('**/api/v1/auth/password-resets', async (route) => {
      await route.fetch();
      await route.abort('failed');
    });
    await reset(page);
    await expect(page.getByRole('status')).toContainText('نتیجهٔ تغییر رمز عبور تأیید نشد');
    expect((await post('sign-in', { email: a.email, password: 'Abcdef1!' })).status).toBe(401);
    expect((await post('sign-in', { email: a.email, password: 'Newpass2!' })).status).toBe(200);
    await page.unroute('**/api/v1/auth/password-resets');
    await reset(page);
    await expect(page.getByRole('status')).toContainText('این پیوند معتبر نیست');
    await db.pool.query(
      "UPDATE auth_email_request SET created_at=clock_timestamp()-interval '61 seconds' WHERE scope=$1",
      [`reset:${a.email}`],
    );
    const fresh = await recovery(page, db, a.email);
    await page.goto(fresh);
    await expect(page.getByLabel('رمز عبور تازه', { exact: true })).toBeVisible();
    await page.getByLabel('رمز عبور تازه', { exact: true }).fill('Nextpass3!');
    await page.getByLabel('تکرار رمز عبور تازه', { exact: true }).fill('Nextpass3!');
    await page.getByRole('button', { name: 'ذخیرهٔ رمز عبور تازه', exact: true }).click();
    await expect(page.getByRole('status')).toContainText('رمز عبور تغییر کرد');
    await login(page, a.email, 'Nextpass3!');
  } finally {
    await db.close();
  }
});
test('real reset preserves an offline logout intent and never unlocks pending sign-in', async ({
  page,
}) => {
  const db = await database();
  try {
    const a = await actor(db);
    await login(page, a.email);
    await page.route('**/api/v1/auth/sign-out', (r) => r.abort('failed'));
    await page.getByRole('button', { name: 'خروج از حساب', exact: true }).click();
    await expect(page.getByText(/خروج از سرور در انتظار اتصال است/)).toBeVisible();
    const intents = () =>
      page.evaluate(() =>
        Object.entries(localStorage).filter(([k]) => k.startsWith('tender.signout.pending.')),
      );
    const before = await intents();
    expect(before).toHaveLength(1);
    const url = await recovery(page, db, a.email);
    await page.goto(url);
    await reset(page);
    await expect(page.getByRole('status')).toContainText('رمز عبور تغییر کرد');
    expect(await intents()).toEqual(before);
    await page.getByRole('link', { name: 'ورود', exact: true }).click();
    await expect(page.getByRole('button', { name: 'ورود', exact: true })).toBeDisabled();
    await page.unroute('**/api/v1/auth/sign-out');
    await page.reload();
    await expect(page.getByRole('button', { name: 'ورود', exact: true })).toBeEnabled();
    await page.getByLabel('ایمیل', { exact: true }).fill(a.email);
    await page.getByLabel('رمز عبور', { exact: true }).fill('Newpass2!');
    await page.getByRole('button', { name: 'ورود', exact: true }).click();
    await expect(page).toHaveURL('/account');
  } finally {
    await db.close();
  }
});
test('delayed reset cookie response holds browser mutex before another tab signs in as B', async ({
  page,
  context,
}) => {
  const db = await database();
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  try {
    const a = await actor(db),
      b = await actor(db);
    await login(page, a.email);
    const url = await recovery(page, db, a.email);
    await page.goto(url);
    const tab = await context.newPage();
    await tab.goto('/signin');
    await tab.getByLabel('ایمیل', { exact: true }).fill(b.email);
    await tab.getByLabel('رمز عبور', { exact: true }).fill('Abcdef1!');
    let arrived!: () => void;
    const committed = new Promise<void>((r) => (arrived = r));
    await page.route('**/api/v1/auth/password-resets', async (route) => {
      const response = await route.fetch();
      arrived();
      await gate;
      await route.fulfill({ response });
    });
    await reset(page);
    await committed;
    let signins = 0;
    tab.on('request', (r) => {
      if (r.url().endsWith('/auth/sign-in')) signins++;
    });
    await tab.getByRole('button', { name: 'ورود', exact: true }).click();
    await expect(tab.getByRole('button', { name: 'در حال ورود…', exact: true })).toBeDisabled();
    expect(signins).toBe(0);
    release();
    await expect(tab).toHaveURL('/account');
    await expect(tab.getByText(b.email, { exact: true })).toBeVisible();
    await tab.reload();
    await expect(tab.getByText(b.email, { exact: true })).toBeVisible();
    await tab.close();
  } finally {
    release();
    await db.close();
  }
});

for (const reason of ['expired', 'replaced'] as const) {
  test(`real ${reason} proof offers fresh worker recovery and completes reset`, async ({
    page,
  }) => {
    const db = await database();
    try {
      const a = await actor(db);
      const url = await recovery(page, db, a.email);
      if (reason === 'expired')
        await db.pool.query(
          "UPDATE auth_email_link SET expires_at=clock_timestamp() WHERE email=$1 AND purpose='password-reset'",
          [a.email],
        );
      else {
        await db.pool.query(
          "UPDATE auth_email_request SET created_at=clock_timestamp()-interval '61 seconds' WHERE scope=$1",
          [`reset:${a.email}`],
        );
        expect((await post('password-recovery-requests', { email: a.email })).status).toBe(202);
      }
      await page.goto(url);
      await expect(page.getByRole('status')).toContainText('این پیوند معتبر نیست');
      expect(
        (
          await fetch('http://127.0.0.1:3001/api/v1/auth/current-session', {
            headers: { Cookie: a.cookie },
          })
        ).status,
      ).toBe(200);
      await db.pool.query(
        "UPDATE auth_email_request SET created_at=clock_timestamp()-interval '61 seconds' WHERE scope=$1",
        [`reset:${a.email}`],
      );
      const fresh = await recovery(page, db, a.email);
      await page.goto(fresh);
      await reset(page);
      await expect(page.getByRole('status')).toContainText('رمز عبور تغییر کرد');
      await login(page, a.email, 'Newpass2!');
    } finally {
      await db.close();
    }
  });
}
