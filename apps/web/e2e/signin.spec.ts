import { test, expect } from '@playwright/test';
import { messages } from '../src/locales/fa-IR';
let logoutIdentity = { userId: 'actor', sessionId: 'session-actor' };
const account = (id = 'actor', email = 'actor@example.test') => {
  logoutIdentity = { userId: id, sessionId: `session-${id}` };
  return {
    user: { id, email, emailVerified: true, status: 'active' },
    session: {
      id: `session-${id}`,
      expiresAt: '2026-12-19T12:00:00Z',
      renewedAt: '2026-11-19T12:00:00Z',
    },
    start: { destination: '/account', onboardingAvailable: false, discoveryAvailable: false },
  };
};
test.beforeEach(async ({ page }) => {
  logoutIdentity = { userId: 'actor', sessionId: 'session-actor' };
  await page.route('**/api/v1/auth/sign-out-context', (route) =>
    route.fulfill({
      status: 200,
      json: { ...logoutIdentity, installationId: 'a1109f7c-1f5c-4198-a43c-b1aef3a0e782' },
    }),
  );
});

test('sign-in validates, prevents repeats, clears passwords and uses the safe account destination', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let calls = 0;
  await page.route('**/api/v1/auth/sign-in', async (route) => {
    calls++;
    expect(route.request().postDataJSON()).toEqual({
      email: 'actor@example.test',
      password: 'Abcdef1!',
      returnTo: '/account',
    });
    await gate;
    await route.fulfill({ status: 200, json: { status: 'signed-in', destination: '/account' } });
  });
  await page.route('**/api/v1/auth/session-activity', (route) =>
    route.fulfill({ status: 200, json: account() }),
  );
  await page.route('**/api/v1/auth/current-session', (route) =>
    route.fulfill({ status: 200, json: account() }),
  );
  await page.goto('/signin?returnTo=https://evil.test/steal');
  await expect(page).toHaveTitle('تندر');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  const submit = page.getByRole('button', { name: 'ورود', exact: true });
  await submit.click();
  await expect(page.getByLabel('ایمیل', { exact: true })).toBeFocused();
  await expect(page.locator('#email')).toHaveAttribute('aria-invalid', 'true');
  await page.getByLabel('ایمیل', { exact: true }).fill('ACTOR@example.test');
  const password = page.getByLabel('رمز عبور', { exact: true });
  await password.fill('Abcdef1!');
  await expect(password).toHaveAttribute('autocomplete', 'current-password');
  await page.getByRole('button', { name: 'نمایش رمز عبور' }).click();
  await expect(password).toHaveAttribute('type', 'text');
  await submit.click();
  await expect(page.getByRole('button', { name: 'در حال ورود…' })).toBeDisabled();
  await expect(page.getByRole('button', { name: messages.authBack, exact: true })).toBeDisabled();
  await expect.poll(() => calls).toBe(1);
  let releaseAccount!: () => void;
  const accountGate = new Promise<void>((resolve) => {
    releaseAccount = resolve;
  });
  let accountRequested = false;
  await page.route('**/account?*', async (route) => {
    accountRequested = true;
    await accountGate;
    await route.continue();
  });
  try {
    release();
    await expect.poll(() => accountRequested).toBe(true);
    await expect(
      page.getByRole('button', { name: messages.signingIn, exact: true }),
    ).toBeDisabled();
    await expect(page.getByRole('button', { name: messages.authBack, exact: true })).toBeDisabled();
  } finally {
    releaseAccount();
  }
  await expect(page).toHaveURL('/account');
  await expect(page.getByRole('heading', { name: 'حساب شما' })).toBeVisible();
  await expect(page.getByText('actor@example.test', { exact: true })).toBeVisible();
  await expect(page.getByText('تکمیل پروفایل و کشف بازیکن هنوز در دسترس نیستند.')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(
    await page.evaluate(() =>
      [...Object.values(localStorage), ...Object.values(sessionStorage)].join(' '),
    ),
  ).not.toContain('Abcdef1!');
  expect(errors).toEqual([]);
});

test('generic credential and network failures preserve email, clear passwords and permit retry', async ({
  page,
}) => {
  let calls = 0;
  await page.route('**/api/v1/auth/sign-in', (route) => {
    calls++;
    return calls === 1
      ? route.fulfill({ status: 401, json: { message: 'ignored server detail' } })
      : route.abort('failed');
  });
  await page.goto('/signin');
  const email = page.getByLabel('ایمیل', { exact: true });
  const password = page.getByLabel('رمز عبور', { exact: true });
  await email.fill('actor@example.test');
  await password.fill('bad');
  await page.getByRole('button', { name: 'ورود', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('ایمیل یا رمز عبور درست نیست');
  await expect(password).toHaveValue('');
  await expect(email).toHaveValue('actor@example.test');
  await password.fill('Abcdef1!');
  await page.getByRole('button', { name: 'ورود', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('ارتباط برقرار نشد');
  await expect(password).toHaveValue('');
  await expect(page.getByRole('button', { name: 'ورود', exact: true })).toBeEnabled();
});

test('unverified credentials lead to the real verification-request form without account access', async ({
  page,
}) => {
  await page.route('**/api/v1/auth/sign-in', (route) =>
    route.fulfill({
      status: 200,
      json: { status: 'verification-required', destination: '/verification-request' },
    }),
  );
  await page.goto('/signin');
  await page.getByLabel('ایمیل', { exact: true }).fill('pending@example.test');
  await page.getByLabel('رمز عبور', { exact: true }).fill('Abcdef1!');
  await page.getByRole('button', { name: 'ورود', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('ابتدا ایمیل خود را تأیید کنید');
  await expect(page.getByLabel('رمز عبور', { exact: true })).toHaveValue('');
  await expect(page).toHaveURL('/signin');
  await page.getByRole('link', { name: 'درخواست ایمیل تأیید' }).click();
  await expect(page).toHaveURL('/verification-request');
});

test('sign-in obeys the server wait across email edits and suspended-tab time', async ({
  page,
}) => {
  await page.route('**/api/v1/auth/sign-in', (route) =>
    route.fulfill({ status: 429, headers: { 'Retry-After': '900' }, json: { retryAfter: 900 } }),
  );
  await page.goto('/signin');
  const now = new Date('2026-11-19T12:00:00Z');
  await page.clock.install({ time: now });
  await page.clock.pauseAt(now);
  await page.getByLabel('ایمیل', { exact: true }).fill('actor@example.test');
  await page.getByLabel('رمز عبور', { exact: true }).fill('bad');
  const submit = page.getByRole('button', { name: 'ورود', exact: true });
  await submit.click();
  await expect(page.getByRole('timer')).toContainText('۹۰۰');
  await page.getByLabel('ایمیل', { exact: true }).fill('other@example.test');
  await expect(submit).toBeDisabled();
  await page.clock.setSystemTime(new Date(now.getTime() + 901000));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(submit).toBeEnabled();
  await expect(page.getByRole('timer')).toHaveCount(0);
});

test('account view hides stale identity on lifecycle invalidation and reauthorizes the new account', async ({
  page,
}) => {
  let value = account();
  let unavailable = false;
  await page.route('**/api/v1/auth/session-activity', (route) =>
    route.fulfill({ status: 200, json: value }),
  );
  await page.route('**/api/v1/auth/current-session', (route) =>
    route.fulfill({ status: unavailable ? 503 : 200, json: unavailable ? {} : value }),
  );
  await page.goto('/account');
  await expect(page.getByText('actor@example.test', { exact: true })).toBeVisible();
  value = account('other', 'other@example.test');
  await page.evaluate(() => {
    const channel = new BroadcastChannel('tender:session-lifecycle');
    channel.postMessage({ type: 'session-changed' });
    channel.close();
  });
  await expect(page.getByText('other@example.test', { exact: true })).toBeVisible();
  await expect(page.getByText('actor@example.test', { exact: true })).toHaveCount(0);
  unavailable = true;
  await page.evaluate(() => window.dispatchEvent(new Event('tender:session-invalidated')));
  await expect(page.getByRole('status')).toContainText('دسترسی به حساب فعلاً ممکن نیست');
  await expect(page.getByText('other@example.test', { exact: true })).toHaveCount(0);
  await expect(page.locator('a[href="/signin"]')).toHaveCount(0);
});

test('unauthorized account requires sign-in; verification continuation retains the actual signed-in account', async ({
  page,
}) => {
  await page.route('**/api/v1/auth/session-activity', (route) =>
    route.fulfill({ status: 401, json: {} }),
  );
  await page.route('**/api/v1/auth/current-session', (route) =>
    route.fulfill({ status: 401, json: {} }),
  );
  await page.goto('/account');
  await expect(page.getByRole('status')).toContainText('دوباره وارد شوید');
  await expect(page.getByRole('link', { name: 'ورود', exact: true })).toHaveAttribute(
    'href',
    '/signin?reason=session&returnTo=%2Faccount',
  );
  await page.route('**/api/v1/auth/verify-email', (route) =>
    route.fulfill({ status: 202, json: { verified: true } }),
  );
  await page.goto('/verify-email#' + 'A'.repeat(43));
  await page.getByRole('button', { name: 'ادامه و تأیید ایمیل' }).click();
  await page.route('**/api/v1/auth/session-activity', (route) =>
    route.fulfill({ status: 200, json: account('other', 'other@example.test') }),
  );
  await page.route('**/api/v1/auth/current-session', (route) =>
    route.fulfill({ status: 200, json: account('other', 'other@example.test') }),
  );
  await page.getByRole('link', { name: 'ادامه با حساب فعلی' }).click();
  await expect(page).toHaveURL('/account');
  await expect(page.getByText('other@example.test', { exact: true })).toBeVisible();
});
