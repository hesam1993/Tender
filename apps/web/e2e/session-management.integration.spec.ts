import { test, expect, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createDatabase } from '../../../packages/database/dist/index.js';
import { messages } from '../src/locales/fa-IR';
const origin = 'http://127.0.0.1:3000';
async function database() {
  if (!process.env.TEST_DATABASE_URL || !process.env.TENDER_E2E_SCHEMA_FILE)
    throw new Error('Isolated database required');
  const { schema } = JSON.parse(await readFile(process.env.TENDER_E2E_SCHEMA_FILE, 'utf8'));
  if (!/^signin_e2e_[a-f0-9]{32}$/.test(schema)) throw new Error('Unsafe schema');
  const url = new URL(process.env.TEST_DATABASE_URL);
  url.searchParams.set('options', `-csearch_path=${schema}`);
  return createDatabase(url.toString());
}
async function actor(page: Page) {
  const db = await database();
  const email = `manage-browser-${randomUUID()}@example.test`;
  try {
    await db.pool.query('TRUNCATE auth_signin_attempt,auth_signin_cooldown,auth_email_request');
    expect(
      (
        await page.request.post('/api/v1/auth/sign-up', {
          headers: { Origin: origin },
          data: { email, password: 'Abcdef1!' },
        })
      ).status(),
    ).toBe(202);
    const job = (
      await db.pool.query('SELECT url FROM auth_mail_outbox WHERE recipient=$1', [email])
    ).rows[0];
    expect(
      (
        await page.request.post('/api/v1/auth/verify-email', {
          headers: { Origin: origin },
          data: { token: new URL(job.url).hash.slice(1) },
        })
      ).status(),
    ).toBe(202);
    return email;
  } finally {
    await db.close();
  }
}
async function login(page: Page, email: string) {
  await page.goto('/signin');
  await page.getByLabel('ایمیل', { exact: true }).fill(email);
  await page.getByLabel('رمز عبور', { exact: true }).fill('Abcdef1!');
  await page.getByRole('button', { name: 'ورود', exact: true }).click();
  await expect(page).toHaveURL('/account');
}
async function settings(page: Page, email: string) {
  await login(page, email);
  await page.getByRole('link', { name: 'نشست‌های فعال', exact: true }).click();
  await expect(page).toHaveURL('/settings/sessions');
  await expect(page.getByText('این نشست', { exact: true })).toBeVisible();
}
test.beforeEach(() =>
  test.skip(!process.env.TEST_DATABASE_URL, 'Requires isolated real API fixture'),
);

test('real session inventory, explicit other-session confirmation, immediate revocation and own sign-out', async ({
  page,
  playwright,
}, info) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const email = await actor(page);
  const remote = await playwright.request.newContext({
    baseURL: origin,
    userAgent: 'Mozilla/5.0 (Android) Chrome/120.0',
  });
  try {
    expect(
      (
        await remote.post('/api/v1/auth/sign-in', {
          headers: { Origin: origin },
          data: { email, password: 'Abcdef1!' },
        })
      ).status(),
    ).toBe(200);
    await settings(page, email);
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    await expect(page.getByText('اندروید · کروم', { exact: true })).toBeVisible();
    await page.screenshot({ path: info.outputPath(`sessions-${info.project.name}.png`) });
    await page.getByRole('button', { name: 'پایان نشست', exact: true }).click();
    await expect(page.getByRole('button', { name: 'تأیید', exact: true })).toBeFocused();
    expect((await remote.get('/api/v1/auth/current-session')).status()).toBe(200);
    await page.getByRole('button', { name: 'انصراف', exact: true }).click();
    await expect(page.getByRole('button', { name: 'پایان نشست', exact: true })).toBeFocused();
    await page.getByRole('button', { name: 'پایان نشست', exact: true }).click();
    await page.getByRole('button', { name: 'تأیید', exact: true }).click();
    await expect(page.getByText('نشست انتخاب‌شده پایان یافت.', { exact: true })).toBeVisible();
    expect((await remote.get('/api/v1/auth/current-session')).status()).toBe(401);
    await expect(page.getByText('نشست فعال دیگری ندارید.', { exact: true })).toBeVisible();
    let releaseSignOut!: () => void;
    const signOutGate = new Promise<void>((resolve) => {
      releaseSignOut = resolve;
    });
    await page.route('**/api/v1/auth/sign-out', async (route) => {
      await signOutGate;
      await route.continue();
    });
    await page.getByRole('button', { name: 'خروج از این نشست', exact: true }).click();
    await page.getByRole('button', { name: 'تأیید', exact: true }).click();
    try {
      await expect(
        page.getByRole('button', { name: messages.backAccount, exact: true }),
      ).toBeDisabled();
    } finally {
      releaseSignOut();
    }
    await expect(page).toHaveURL('/signin');
    expect((await page.request.get('/api/v1/auth/current-session')).status()).toBe(401);
    expect(errors).toEqual([]);
  } finally {
    await remote.dispose();
  }
});

test('all-other revocation preserves current access and inventory errors remain retryable rather than empty', async ({
  page,
  playwright,
}) => {
  const email = await actor(page);
  const remote = await playwright.request.newContext({ baseURL: origin });
  try {
    await remote.post('/api/v1/auth/sign-in', {
      headers: { Origin: origin },
      data: { email, password: 'Abcdef1!' },
    });
    await settings(page, email);
    await page.route('**/api/v1/auth/sessions?**', (route) =>
      route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ message: 'Unavailable' }),
      }),
    );
    await page.getByRole('button', { name: 'بررسی دوبارهٔ نشست‌ها', exact: true }).click();
    await expect(
      page.getByText(
        'فهرست نشست‌ها دریافت نشد؛ این پیام به معنی نبود نشست دیگر نیست. دوباره تلاش کنید.',
        { exact: true },
      ),
    ).toBeVisible();
    await expect(page.getByText('نشست فعال دیگری ندارید.', { exact: true })).toHaveCount(0);
    await page.unroute('**/api/v1/auth/sessions?**');
    await page.getByRole('button', { name: 'بررسی دوبارهٔ نشست‌ها', exact: true }).click();
    await expect(page.getByText('این نشست', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'پایان همهٔ نشست‌های دیگر', exact: true }).click();
    await page.getByRole('button', { name: 'تأیید', exact: true }).click();
    await expect(page.getByText('همهٔ نشست‌های دیگر پایان یافتند.', { exact: true })).toBeVisible();
    expect((await remote.get('/api/v1/auth/current-session')).status()).toBe(401);
    expect((await page.request.get('/api/v1/auth/current-session')).status()).toBe(200);
  } finally {
    await remote.dispose();
  }
});

test('lost committed revocation gives uncertain feedback, never replays automatically and refreshes authoritative state', async ({
  page,
  playwright,
}) => {
  const email = await actor(page);
  const remote = await playwright.request.newContext({ baseURL: origin });
  let requests = 0;
  try {
    await remote.post('/api/v1/auth/sign-in', {
      headers: { Origin: origin },
      data: { email, password: 'Abcdef1!' },
    });
    await settings(page, email);
    await page.route('**/api/v1/auth/session-revocations', async (route) => {
      requests++;
      const response = await route.fetch();
      expect(response.status()).toBe(200);
      await route.abort('failed');
    });
    await page.getByRole('button', { name: 'پایان نشست', exact: true }).click();
    await page.getByRole('button', { name: 'تأیید', exact: true }).click();
    await expect(
      page.getByText(
        'نتیجهٔ پایان نشست تأیید نشد؛ ممکن است انجام شده باشد. فهرست را دوباره بررسی کنید. درخواست خودکار تکرار نمی‌شود.',
        { exact: true },
      ),
    ).toBeVisible();
    expect((await remote.get('/api/v1/auth/current-session')).status()).toBe(401);
    await page.unroute('**/api/v1/auth/session-revocations');
    await page.getByRole('button', { name: 'بررسی دوبارهٔ نشست‌ها', exact: true }).click();
    await expect(page.getByText('نشست فعال دیگری ندارید.', { exact: true })).toBeVisible();
    expect(requests).toBe(1);
  } finally {
    await remote.dispose();
  }
});

test('old account confirmation cannot revoke sessions after cookie switches to another account', async ({
  page,
  playwright,
  context,
}) => {
  const a = await actor(page);
  await settings(page, a);
  await page.getByRole('button', { name: 'پایان همهٔ نشست‌های دیگر', exact: true }).click();
  const b = await actor(page);
  const other = await playwright.request.newContext({ baseURL: origin });
  try {
    await other.post('/api/v1/auth/sign-in', {
      headers: { Origin: origin },
      data: { email: b, password: 'Abcdef1!' },
    });
    expect(
      (
        await page.request.post('/api/v1/auth/sign-in', {
          headers: { Origin: origin },
          data: { email: b, password: 'Abcdef1!' },
        })
      ).status(),
    ).toBe(200);
    let writes = 0;
    page.on('request', (req) => {
      if (req.url().endsWith('/session-revocations')) writes++;
    });
    await page.getByRole('button', { name: 'تأیید', exact: true }).click();
    await expect(
      page.getByText('نشست حساب تغییر کرده است. فهرست را دوباره بررسی کنید.', { exact: true }),
    ).toBeVisible();
    expect(writes).toBe(0);
    expect((await other.get('/api/v1/auth/current-session')).status()).toBe(200);
    expect((await (await page.request.get('/api/v1/auth/current-session')).json()).user.email).toBe(
      b,
    );
    expect((await context.storageState()).cookies.some((c) => c.name.includes('session'))).toBe(
      true,
    );
  } finally {
    await other.dispose();
  }
});

test('current-session sign-out locks offline and completes before restoring access after reconnect', async ({
  page,
  context,
}) => {
  const email = await actor(page);
  await settings(page, email);
  await page.getByRole('button', { name: 'خروج از این نشست', exact: true }).click();
  await context.setOffline(true);
  await page.getByRole('button', { name: 'تأیید', exact: true }).click();
  await expect(
    page.getByText(
      'برنامه قفل شده است. خروج از سرور در انتظار اتصال است؛ پیش از دسترسی دوباره، خروج تکمیل می‌شود.',
      { exact: true },
    ),
  ).toBeVisible();
  await expect(page.getByText('این نشست', { exact: true })).toHaveCount(0);
  await context.setOffline(false);
  await expect
    .poll(async () => (await page.request.get('/api/v1/auth/current-session')).status())
    .toBe(401);
  await page.goto('/settings/sessions');
  await expect(page.getByText('این نشست', { exact: true })).toHaveCount(0);
});

test('session pages retain the current marker across pagination without imposing a session cap', async ({
  page,
}) => {
  const email = await actor(page);
  await settings(page, email);
  const db = await database();
  try {
    const user = (await db.pool.query('SELECT id FROM auth_user WHERE email=$1', [email])).rows[0];
    for (let i = 0; i < 23; i++)
      await db.pool.query(
        `INSERT INTO auth_session(id,token,user_id,expires_at,created_at,updated_at,user_agent) VALUES($1,$2,$3,clock_timestamp()+interval '10 days',clock_timestamp(),clock_timestamp(),'Unknown')`,
        [randomUUID(), randomUUID(), user.id],
      );
    await page.getByRole('button', { name: 'بررسی دوبارهٔ نشست‌ها', exact: true }).click();
    await expect(page.getByRole('button', { name: 'پایان نشست', exact: true })).toHaveCount(20);
    await page.getByRole('button', { name: 'صفحهٔ بعد', exact: true }).click();
    await expect(page.getByRole('button', { name: 'پایان نشست', exact: true })).toHaveCount(3);
    await expect(page.getByText('این نشست', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'صفحهٔ نخست', exact: true }).click();
    await expect(page.getByRole('button', { name: 'پایان نشست', exact: true })).toHaveCount(20);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
  } finally {
    await db.close();
  }
});

test('logout in another tab during a committed delayed revocation prevents private settings restoration', async ({
  page,
  context,
  playwright,
}) => {
  const email = await actor(page);
  const remote = await playwright.request.newContext({ baseURL: origin });
  const tab = await context.newPage();
  let release!: () => void, committed!: () => void;
  const gate = new Promise<void>((r) => {
      release = r;
    }),
    done = new Promise<void>((r) => {
      committed = r;
    });
  try {
    await remote.post('/api/v1/auth/sign-in', {
      headers: { Origin: origin },
      data: { email, password: 'Abcdef1!' },
    });
    await settings(page, email);
    await tab.goto('/account');
    await expect(tab.getByText(email, { exact: true })).toBeVisible();
    await page.route('**/api/v1/auth/session-revocations', async (route) => {
      const response = await route.fetch();
      committed();
      await gate;
      await route.fulfill({ response });
    });
    await page.getByRole('button', { name: 'پایان نشست', exact: true }).click();
    await page.getByRole('button', { name: 'تأیید', exact: true }).click();
    await done;
    await tab.getByRole('button', { name: 'خروج از حساب', exact: true }).click();
    await expect(tab.getByText(/خروج از سرور در انتظار اتصال/)).toBeVisible();
    release();
    await expect
      .poll(async () => (await context.request.get('/api/v1/auth/current-session')).status())
      .toBe(401);
    await expect(page.getByText('این نشست', { exact: true })).toHaveCount(0);
    expect((await remote.get('/api/v1/auth/current-session')).status()).toBe(401);
  } finally {
    release();
    await tab.close();
    await remote.dispose();
  }
});

test('coordination failure blocks mutation and pagehide clears the private session inventory', async ({
  page,
}) => {
  const email = await actor(page);
  await settings(page, email);
  await page.evaluate(() =>
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })),
  );
  await expect(page.getByText('این نشست', { exact: true })).toHaveCount(0);
  await page.evaluate(() =>
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })),
  );
  await expect(page.getByText('این نشست', { exact: true })).toBeVisible();
  await page.evaluate(() => {
    const locks = navigator.locks;
    Object.defineProperty(navigator, 'locks', { configurable: true, value: undefined });
    window.addEventListener(
      'auth10:restore-locks',
      () => {
        Object.defineProperty(navigator, 'locks', { configurable: true, value: locks });
      },
      { once: true },
    );
  });
  let writes = 0;
  page.on('request', (req) => {
    if (req.url().endsWith('/session-revocations')) writes++;
  });
  await page.getByRole('button', { name: 'پایان همهٔ نشست‌های دیگر', exact: true }).click();
  await page.getByRole('button', { name: 'تأیید', exact: true }).click();
  await expect(
    page.getByText(/برنامه قفل شده است. ذخیره یا خواندن درخواست خروج ممکن نشد/),
  ).toBeVisible();
  expect(writes).toBe(0);
  expect((await page.request.get('/api/v1/auth/current-session')).status()).toBe(200);
  await page.evaluate(() => window.dispatchEvent(new Event('auth10:restore-locks')));
  await page.getByRole('button', { name: 'تلاش دوباره برای خروج', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'بررسی دوبارهٔ نشست‌ها', exact: true }),
  ).toBeEnabled();
  await page.getByRole('button', { name: 'بررسی دوبارهٔ نشست‌ها', exact: true }).click();
  await expect(page.getByText('این نشست', { exact: true })).toBeVisible();
  expect(writes).toBe(0);
});
