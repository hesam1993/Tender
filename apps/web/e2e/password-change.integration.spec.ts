import { test, expect, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createDatabase } from '../../../packages/database/dist/index.js';
const origin = 'http://127.0.0.1:3000',
  old = 'Abcdef1!',
  fresh = 'Newpass2!';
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
  const email = `change-browser-${randomUUID()}@example.test`;
  try {
    await db.pool.query('TRUNCATE auth_signin_attempt,auth_signin_cooldown,auth_email_request');
    expect(
      (
        await page.request.post('/api/v1/auth/sign-up', {
          headers: { Origin: origin },
          data: { email, password: old },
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
async function login(page: Page, email: string, password = old) {
  await page.goto('/signin');
  await page.getByLabel('ایمیل', { exact: true }).fill(email);
  await page.getByLabel('رمز عبور', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'ورود', exact: true }).click();
  await expect(page).toHaveURL('/account');
  await expect(page.getByText(email, { exact: true })).toBeVisible();
}
async function settings(page: Page, email: string) {
  await login(page, email);
  await page.getByRole('link', { name: 'تغییر رمز عبور', exact: true }).click();
  await expect(page).toHaveURL('/settings/password');
  await expect(page.getByLabel('رمز عبور فعلی', { exact: true })).toBeVisible();
}
async function fill(page: Page, current = old, password = fresh) {
  await page.getByLabel('رمز عبور فعلی', { exact: true }).fill(current);
  await page.getByLabel('رمز عبور تازه', { exact: true }).fill(password);
  await page.getByLabel('تکرار رمز عبور تازه', { exact: true }).fill(password);
}
const submit = (page: Page) =>
  page.getByRole('button', { name: 'ذخیرهٔ رمز عبور تازه', exact: true }).click();
test.beforeEach(() => {
  test.skip(!process.env.TEST_DATABASE_URL, 'Requires isolated real API fixture');
});

test('real account/settings/current-password corrections, rotation, other-device revocation and real sign-in/logout', async ({
  page,
  context,
  playwright,
}, info) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const email = await actor(page),
    device = await playwright.request.newContext({ baseURL: origin });
  try {
    expect(
      (
        await device.post('/api/v1/auth/sign-in', {
          headers: { Origin: origin },
          data: { email, password: old },
        })
      ).status(),
    ).toBe(200);
    await settings(page, email);
    await expect(page).toHaveTitle('تندر');
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
    const current = page.getByLabel('رمز عبور فعلی', { exact: true });
    await expect(current).toHaveAttribute('autocomplete', 'current-password');
    await expect(page.getByLabel('رمز عبور تازه', { exact: true })).toHaveAttribute(
      'autocomplete',
      'new-password',
    );
    await page.getByRole('button', { name: 'نمایش رمز عبور', exact: true }).first().click();
    await expect(current).toHaveAttribute('type', 'text');
    await fill(page, old, 'bad');
    await submit(page);
    await expect(page.getByLabel('رمز عبور تازه', { exact: true })).toBeFocused();
    await expect(page.getByLabel('رمز عبور تازه', { exact: true })).toHaveAttribute(
      'aria-invalid',
      'true',
    );
    await fill(page);
    await page.getByLabel('تکرار رمز عبور تازه', { exact: true }).fill('Otherpass3!');
    await submit(page);
    await expect(page.getByLabel('تکرار رمز عبور تازه', { exact: true })).toBeFocused();
    await fill(page, 'wrong');
    await submit(page);
    await expect(
      page.getByText('رمز عبور فعلی درست نیست. دوباره وارد کنید.', { exact: true }),
    ).toBeVisible();
    await expect(current).toHaveValue('');
    await expect(current).toBeFocused();
    const before = await (await context.request.get('/api/v1/auth/current-session')).json();
    await fill(page);
    await page.screenshot({
      path: `/private/tmp/tender-change-form-${info.project.name}.png`,
      fullPage: true,
    });
    await submit(page);
    await expect(page.getByRole('status')).toContainText('رمز عبور تغییر کرد');
    await page.screenshot({
      path: `/private/tmp/tender-change-success-${info.project.name}.png`,
      fullPage: true,
    });
    const after = await (await context.request.get('/api/v1/auth/current-session')).json();
    expect(after.session.id).not.toBe(before.session.id);
    expect((await device.get('/api/v1/auth/current-session')).status()).toBe(401);
    expect(
      (
        await device.post('/api/v1/auth/sign-in', {
          headers: { Origin: origin },
          data: { email, password: old },
        })
      ).status(),
    ).toBe(401);
    await page.getByRole('link', { name: 'بازگشت به حساب', exact: true }).click();
    await expect(page.getByText(email, { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'خروج از حساب', exact: true }).click();
    await expect(page).toHaveURL('/signin');
    await login(page, email, fresh);
    expect(errors).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  } finally {
    await device.dispose();
  }
});

test('logout queued in another tab during a committed delayed change revokes the rotated successor', async ({
  page,
  context,
}) => {
  const email = await actor(page);
  await settings(page, email);
  const tab = await context.newPage();
  await tab.goto('/account');
  await expect(tab.getByText(email, { exact: true })).toBeVisible();
  let release!: () => void;
  const gate = new Promise<void>((r) => {
    release = r;
  });
  let committed!: () => void;
  const done = new Promise<void>((r) => {
    committed = r;
  });
  await page.route('**/api/v1/auth/password-changes', async (route) => {
    const response = await route.fetch();
    committed();
    await gate;
    await route.fulfill({ response });
  });
  await fill(page);
  await submit(page);
  await done;
  await tab.getByRole('button', { name: 'خروج از حساب', exact: true }).click();
  await expect(tab.getByText(/خروج از سرور در انتظار اتصال/)).toBeVisible();
  release();
  await expect
    .poll(async () => (await context.request.get('/api/v1/auth/current-session')).status())
    .toBe(401);
  await expect(page.getByLabel('رمز عبور فعلی', { exact: true })).toHaveCount(0);
  await tab.close();
});

test('lost real committed response gives uncertain feedback and supports explicit new-password sign-in', async ({
  page,
  context,
}) => {
  const email = await actor(page);
  await settings(page, email);
  let count = 0;
  await page.route('**/api/v1/auth/password-changes', async (route) => {
    count++;
    expect((await route.fetch()).status()).toBe(200);
    await route.abort('failed');
  });
  await fill(page);
  await submit(page);
  await expect(page.getByRole('status')).toContainText('نتیجهٔ تغییر رمز عبور تأیید نشد');
  expect(count).toBe(1);
  await expect(page.locator('input')).toHaveCount(0);
  await context.setOffline(false);
  await login(page, email, fresh);
});

test('stale A form after same-password B cookie switch never changes B', async ({
  page,
  context,
}) => {
  const a = await actor(page),
    b = await actor(page);
  await settings(page, a);
  await fill(page);
  expect(
    (
      await context.request.post('/api/v1/auth/sign-in', {
        headers: { Origin: origin },
        data: { email: b, password: old },
      })
    ).status(),
  ).toBe(200);
  await submit(page);
  await expect(page.getByRole('status')).toContainText('نشست حساب تغییر کرده است');
  expect(
    (
      await context.request.post('/api/v1/auth/sign-in', {
        headers: { Origin: origin },
        data: { email: b, password: old },
      })
    ).status(),
  ).toBe(200);
});

test('passwords stay transient across pagehide/BFCache and never enter browser storage', async ({
  page,
}) => {
  const email = await actor(page);
  await settings(page, email);
  await fill(page);
  const storage = await page.evaluate(async () => {
    const values = [
      JSON.stringify(Object.entries(localStorage)),
      JSON.stringify(Object.entries(sessionStorage)),
    ];
    const data = await new Promise<string>((resolve, reject) => {
      const open = indexedDB.open('tender-auth-lifecycle', 1);
      open.onerror = () => reject(new Error('Cannot inspect auth storage'));
      open.onsuccess = () => {
        const db = open.result;
        const r = db.transaction('state', 'readonly').objectStore('state').getAll();
        r.onsuccess = () => {
          resolve(JSON.stringify(r.result));
          db.close();
        };
      };
    });
    return values.join('') + data;
  });
  expect(storage).not.toContain(old);
  expect(storage).not.toContain(fresh);
  await page.evaluate(() =>
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })),
  );
  await page.evaluate(() =>
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })),
  );
  await expect(page.getByLabel('رمز عبور فعلی', { exact: true })).toHaveValue('');
  await expect(page.getByLabel('رمز عبور تازه', { exact: true })).toHaveValue('');
});

test('after rotation offline logout survives reload and revokes the actual replacement on reconnect', async ({
  page,
  context,
}) => {
  const email = await actor(page);
  await settings(page, email);
  await fill(page);
  await submit(page);
  await expect(page.getByRole('status')).toContainText('رمز عبور تغییر کرد');
  await page.getByRole('link', { name: 'بازگشت به حساب', exact: true }).click();
  await expect(page.getByText(email, { exact: true })).toBeVisible();
  let blocked = true;
  await page.route('**/api/v1/auth/sign-out', (route) =>
    blocked ? route.abort('failed') : route.continue(),
  );
  await page.getByRole('button', { name: 'خروج از حساب', exact: true }).click();
  await expect(page.getByText(/خروج از سرور در انتظار اتصال/)).toBeVisible();
  await page.reload();
  await expect(page.getByText(/خروج از سرور در انتظار اتصال/)).toBeVisible();
  blocked = false;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect
    .poll(async () => (await context.request.get('/api/v1/auth/current-session')).status())
    .toBe(401);
  await expect(page.getByText(email, { exact: true })).toHaveCount(0);
});

for (const failure of ['locks', 'storage'] as const) {
  test(`unavailable ${failure} before change fails closed without a credential request`, async ({
    page,
  }) => {
    const email = await actor(page);
    await settings(page, email);
    let requests = 0;
    page.on('request', (r) => {
      if (r.url().endsWith('/auth/password-changes')) requests++;
    });
    await page.evaluate((mode) => {
      if (mode === 'locks')
        Object.defineProperty(navigator, 'locks', { value: undefined, configurable: true });
      else {
        Reflect.set(window, 'savedAuthTransaction', IDBDatabase.prototype.transaction);
        IDBDatabase.prototype.transaction = () => {
          throw new Error('Test storage denied');
        };
      }
    }, failure);
    await fill(page);
    await submit(page);
    await expect(
      page.getByText(
        'هماهنگی یا ذخیره‌سازی مرورگر در دسترس نیست. تغییر رمز عبور ارسال نشد؛ دسترسی مرورگر را بررسی و دوباره تلاش کنید.',
        { exact: true },
      ),
    ).toBeVisible();
    expect(requests).toBe(0);
    if (failure === 'storage')
      await page.evaluate(() => {
        IDBDatabase.prototype.transaction = Reflect.get(window, 'savedAuthTransaction');
      });
  });
}

test('storage failure after actual commit reports committed change and permits authoritative recovery', async ({
  page,
  context,
}) => {
  const email = await actor(page);
  await settings(page, email);
  await page.route('**/api/v1/auth/password-changes', async (route) => {
    const response = await route.fetch();
    expect(response.status()).toBe(200);
    await page.evaluate(() => {
      Reflect.set(window, 'savedAuthTransaction', IDBDatabase.prototype.transaction);
      IDBDatabase.prototype.transaction = () => {
        throw new Error('Test storage denied');
      };
    });
    await route.fulfill({ response });
  });
  await fill(page);
  await submit(page);
  await expect(
    page.getByText(
      'رمز عبور در سرور تغییر کرد؛ دسترسی این مرورگر هنوز برقرار نیست. وضعیت خروج، اتصال و ذخیره‌سازی را بررسی کنید.',
      { exact: true },
    ),
  ).toBeVisible();
  await expect(page.locator('input')).toHaveCount(0);
  await page.evaluate(() => {
    IDBDatabase.prototype.transaction = Reflect.get(window, 'savedAuthTransaction');
  });
  await page.getByRole('button', { name: 'بررسی دوبارهٔ حساب', exact: true }).click();
  await expect(page.getByLabel('رمز عبور فعلی', { exact: true })).toHaveValue('');
  expect((await context.request.get('/api/v1/auth/current-session')).status()).toBe(200);
});

test('slow cookie response keeps duplicate submission blocked after waiting feedback', async ({
  page,
}) => {
  const email = await actor(page);
  await settings(page, email);
  await page.clock.install();
  let release!: () => void;
  const gate = new Promise<void>((r) => {
    release = r;
  });
  let started!: () => void;
  const entered = new Promise<void>((r) => {
    started = r;
  });
  let requests = 0;
  await page.route('**/api/v1/auth/password-changes', async (route) => {
    requests++;
    const response = await route.fetch();
    started();
    await gate;
    await route.fulfill({ response });
  });
  await fill(page);
  await submit(page);
  await entered;
  await page.clock.fastForward(20001);
  await expect(page.getByRole('status')).toContainText('پاسخ سرور هنوز نرسیده است');
  await expect(
    page.getByRole('button', { name: 'در حال تغییر رمز عبور…', exact: true }),
  ).toBeDisabled();
  await page.locator('form').dispatchEvent('submit');
  expect(requests).toBe(1);
  release();
  await expect(page.getByRole('status')).toContainText('رمز عبور تغییر کرد');
});
