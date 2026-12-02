import { test, expect, chromium, type Page } from '@playwright/test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createDatabase } from '../../../packages/database/dist/index.js';
const origin = 'http://127.0.0.1:3000',
  actor = 'browser-session@example.test',
  other = 'browser-other@example.test';
async function fixtureDatabase() {
  const manifest = process.env.TENDER_E2E_SCHEMA_FILE;
  if (!manifest || !process.env.TEST_DATABASE_URL)
    throw new Error('Isolated database fixture required');
  const { schema } = JSON.parse(await readFile(manifest, 'utf8'));
  if (typeof schema !== 'string' || !/^signin_e2e_[a-f0-9]{32}$/.test(schema))
    throw new Error('Unsafe test schema');
  const url = new URL(process.env.TEST_DATABASE_URL);
  url.searchParams.set('options', `-csearch_path=${schema}`);
  return createDatabase(url.toString());
}
async function login(page: Page, email = actor) {
  await page.goto('/signin');
  await page.getByLabel('ایمیل', { exact: true }).fill(email);
  await page.getByLabel('رمز عبور', { exact: true }).fill('Abcdef1!');
  await page.getByRole('button', { name: 'ورود', exact: true }).click();
  await expect(page).toHaveURL('/account');
  await expect(page.getByText(email, { exact: true })).toBeVisible();
}
async function invalidate(sessionId: string, mode: 'expired' | 'revoked') {
  const db = await fixtureDatabase();
  try {
    await db.pool.query(
      mode === 'expired'
        ? "UPDATE auth_session SET expires_at=clock_timestamp()-interval '1 second' WHERE id=$1"
        : 'UPDATE auth_session SET revoked_at=clock_timestamp() WHERE id=$1',
      [sessionId],
    );
  } finally {
    await db.close();
  }
}
test.beforeEach(async () => {
  test.skip(!process.env.TEST_DATABASE_URL, 'Requires the isolated real API fixture');
  const db = await fixtureDatabase();
  try {
    await db.pool.query('TRUNCATE auth_signin_attempt,auth_signin_cooldown');
  } finally {
    await db.close();
  }
});
test('a real closed browser reopens its isolated persistent profile with the same valid account', async ({
  baseURL,
}, info) => {
  const directory = await mkdtemp(join(tmpdir(), 'tender-return-profile-'));
  const mobile = info.project.name === 'mobile';
  const launch = () =>
    chromium.launchPersistentContext(directory, {
      channel: 'chrome',
      headless: true,
      baseURL: baseURL ?? origin,
      viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 900 },
      isMobile: mobile,
      hasTouch: mobile,
    });
  let context = await launch().catch(async (error) => {
    await rm(directory, { recursive: true, force: true });
    throw error;
  });
  try {
    await login(context.pages()[0]!);
    const before = (await context.cookies()).find((cookie) =>
      cookie.name.endsWith('session_token'),
    )!;
    expect(before.httpOnly).toBe(true);
    expect(before.secure).toBe(true);
    expect(before.expires).toBeGreaterThan(Date.now() / 1000 + 29 * 86400);
    await context.close();
    context = await launch();
    const page = context.pages()[0]!;
    await page.goto('/account');
    await expect(page.getByText(actor, { exact: true })).toBeVisible();
    const after = (await context.cookies()).find((cookie) =>
      cookie.name.endsWith('session_token'),
    )!;
    expect(after.value).toBe(before.value);
    expect(after.httpOnly).toBe(true);
    expect(after.secure).toBe(true);
    expect(await page.evaluate(() => document.cookie)).not.toContain('session_token');
  } finally {
    await context.close();
    await rm(directory, { recursive: true, force: true });
  }
});
for (const mode of ['expired', 'revoked'] as const) {
  test(`${mode} sessions require real sign-in and safely switch from account A to B`, async ({
    page,
  }) => {
    await login(page);
    const initial = await (await page.request.get('/api/v1/auth/current-session')).json();
    await invalidate(initial.session.id, mode);
    await page.reload();
    await expect(page.getByRole('status')).toContainText('نشست شما معتبر نیست یا پایان یافته است');
    await expect(page.getByText(actor, { exact: true })).toHaveCount(0);
    const signin = page.getByRole('link', { name: 'ورود', exact: true });
    await expect(signin).toHaveAttribute('href', '/signin?reason=session&returnTo=%2Faccount');
    await signin.click();
    await expect(
      page.getByText(
        'برای بازگشت به حساب، دوباره وارد شوید. پس از ورود، وضعیت حساب فعلی بررسی می‌شود.',
        { exact: true },
      ),
    ).toBeVisible();
    await expect(page.getByLabel('ایمیل', { exact: true })).toHaveValue('');
    await page.getByLabel('ایمیل', { exact: true }).fill(other);
    await page.getByLabel('رمز عبور', { exact: true }).fill('Abcdef1!');
    await page.getByRole('button', { name: 'ورود', exact: true }).click();
    await expect(page).toHaveURL('/account');
    await expect(page.getByText(other, { exact: true })).toBeVisible();
    await expect(page.getByText(actor, { exact: true })).toHaveCount(0);
    const metadata = await page.evaluate(
      () =>
        new Promise<unknown>((resolve, reject) => {
          const open = indexedDB.open('tender-auth-lifecycle', 1);
          open.onerror = () => reject(open.error);
          open.onsuccess = () => {
            const transaction = open.result.transaction('state', 'readonly');
            const read = transaction.objectStore('state').get('current');
            read.onsuccess = () => resolve(read.result);
            transaction.oncomplete = () => open.result.close();
          };
        }),
    );
    const serialized = JSON.stringify(metadata);
    expect(serialized).not.toContain('Abcdef1!');
    expect(serialized).not.toContain(actor);
    expect(serialized).not.toContain('session_token');
    expect(serialized).not.toContain(initial.user.id);
  });
}
for (const failure of ['network', 'unavailable', 'malformed'] as const) {
  test(`${failure} account lookup preserves the server session and offers retry without reauthentication`, async ({
    page,
  }) => {
    await login(page);
    const handler = async (route: import('@playwright/test').Route) =>
      failure === 'network'
        ? route.abort('failed')
        : route.fulfill({
            status: failure === 'unavailable' ? 503 : 200,
            json: failure === 'malformed' ? { user: 'invalid' } : {},
          });
    await page.route('**/api/v1/auth/session-activity', handler);
    await page.route('**/api/v1/auth/current-session', handler);
    await page.reload();
    await expect(page.getByRole('status')).toContainText('دسترسی به حساب فعلاً ممکن نیست');
    await expect(page.getByText(actor, { exact: true })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'ورود', exact: true })).toHaveCount(0);
    expect((await page.request.get('/api/v1/auth/current-session')).status()).toBe(200);
    await page.unroute('**/api/v1/auth/session-activity', handler);
    await page.unroute('**/api/v1/auth/current-session', handler);
    await page.getByRole('button', { name: 'بررسی دوبارهٔ حساب' }).click();
    await expect(page.getByText(actor, { exact: true })).toBeVisible();
  });
}
test('pending expired-session logout finishes before safe recovery can create a different session', async ({
  page,
}) => {
  await login(page);
  const initial = await (await page.request.get('/api/v1/auth/current-session')).json();
  let unavailable = true;
  await page.route('**/api/v1/auth/sign-out', (route) =>
    unavailable ? route.abort('failed') : route.continue(),
  );
  await page.getByRole('button', { name: 'خروج از حساب', exact: true }).click();
  await expect(page.getByText(/خروج از سرور در انتظار اتصال است/)).toBeVisible();
  await invalidate(initial.session.id, 'expired');
  await page.goto('/signin?reason=session&returnTo=https://evil.test/steal');
  await expect(page.getByRole('button', { name: 'ورود', exact: true })).toBeDisabled();
  unavailable = false;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(page.getByRole('button', { name: 'ورود', exact: true })).toBeEnabled();
  await page.getByLabel('ایمیل', { exact: true }).fill(other);
  await page.getByLabel('رمز عبور', { exact: true }).fill('Abcdef1!');
  await page.getByRole('button', { name: 'ورود', exact: true }).click();
  await expect(page).toHaveURL('/account');
  await expect(page.getByText(other, { exact: true })).toBeVisible();
  const db = await fixtureDatabase();
  try {
    expect(
      (await db.pool.query('SELECT revoked_at FROM auth_session WHERE id=$1', [initial.session.id]))
        .rows[0].revoked_at,
    ).not.toBeNull();
  } finally {
    await db.close();
  }
});
