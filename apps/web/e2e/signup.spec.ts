import { test, expect } from '@playwright/test';
import { authAccepted } from '@tender/contracts';
const guidance =
  'اگر حساب تأییدشده دارید، وارد شوید. برای تکمیل تأیید ایمیل می‌توانید پیوند تازه درخواست کنید. برای دریافت راهنمای بازیابی رمز عبور می‌توانید درخواست بدهید.';

test('Persian signup validates fields, focuses errors and toggles password visibility', async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/signup');
  await expect(page).toHaveTitle('تندر');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.locator('html')).toHaveAttribute('lang', 'fa-IR');
  await expect(page.getByRole('heading', { name: 'حساب خودت را بساز' })).toBeVisible();
  await expect(page.getByText(guidance, { exact: true })).toBeVisible();
  await expect(page.locator('a[href="/signin"]')).toHaveCount(1);
  await page.getByRole('button', { name: 'ساخت حساب', exact: true }).click();
  await expect(page.locator('#email-error')).toBeVisible();
  await expect(page.locator('#email')).toHaveCSS('border-color', 'rgb(180, 35, 24)');
  await expect(page.locator('#email')).toHaveCSS('background-color', 'rgb(254, 243, 242)');
  await expect(page.getByLabel('ایمیل', { exact: true })).toBeFocused();
  await page.getByLabel('ایمیل', { exact: true }).fill('browser@example.test');
  await page.getByLabel('رمز عبور', { exact: true }).fill('short');
  await page.getByRole('button', { name: 'ساخت حساب', exact: true }).click();
  await expect(page.locator('#password-error')).toBeVisible();
  await expect(page.locator('[data-slot=input-group]')).toHaveCSS(
    'border-color',
    'rgb(180, 35, 24)',
  );
  await expect(page.locator('[data-slot=input-group]')).toHaveCSS(
    'background-color',
    'rgb(254, 243, 242)',
  );
  await expect(page.getByLabel('رمز عبور', { exact: true })).toBeFocused();
  await page.getByLabel('رمز عبور', { exact: true }).fill('Abcdef1!');
  await expect(page.locator('#password')).toHaveAttribute('aria-invalid', 'false');
  await expect(page.locator('[data-slot=input-group]')).not.toHaveCSS(
    'border-color',
    'rgb(180, 35, 24)',
  );
  await page.getByRole('button', { name: 'نمایش رمز عبور' }).click();
  await expect(page.locator('#password')).toHaveAttribute('type', 'text');
  await page.getByRole('button', { name: 'پنهان کردن رمز عبور' }).click();
  await expect(page.locator('#password')).toHaveAttribute('type', 'password');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  expect(
    await page.locator('#email').evaluate((el) => el.getBoundingClientRect().height),
  ).toBeGreaterThanOrEqual(48);
  expect(await page.locator('body').evaluate((el) => getComputedStyle(el).fontFamily)).toMatch(
    /vazirmatn/i,
  );
  await page.screenshot({
    path: `/private/tmp/tender-signup-${info.project.name}.png`,
    fullPage: true,
  });
  expect(errors).toEqual([]);
});

test('failed signup preserves email, clears password and never stores it in browser storage', async ({
  page,
}) => {
  await page.route('**/api/v1/auth/sign-up', (route) => route.abort('failed'));
  await page.goto('/signup');
  await page.getByLabel('ایمیل', { exact: true }).fill('failure@example.test');
  await page.getByLabel('رمز عبور', { exact: true }).fill('Abcdef1!');
  await page.getByRole('button', { name: 'ساخت حساب', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('ارتباط برقرار نشد');
  await expect(page.locator('#email')).toHaveValue('failure@example.test');
  await expect(page.locator('#password')).toHaveValue('');
  const storage = await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }));
  expect(storage).not.toContain('Abcdef1!');
});

test('pending signup prevents repeats and accepted response offers generic guidance with server retry time', async ({
  page,
}) => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let calls = 0;
  await page.route('**/api/v1/auth/sign-up', async (route) => {
    calls++;
    await gate;
    await route.fulfill({ status: 202, json: authAccepted });
  });
  await page.route('**/api/v1/auth/verification-requests', (route) =>
    route.fulfill({ status: 429, headers: { 'Retry-After': '60' }, json: { retryAfter: 60 } }),
  );
  await page.goto('/signup');
  const clockTime = new Date('2026-11-12T12:00:00Z');
  await page.clock.install({ time: clockTime });
  await page.clock.pauseAt(clockTime);
  await page.getByLabel('ایمیل', { exact: true }).fill('accepted@example.test');
  await page.getByLabel('رمز عبور', { exact: true }).fill('Abcdef1!');
  await page.getByRole('button', { name: 'ساخت حساب', exact: true }).click();
  await expect(page.getByRole('button', { name: 'در حال ارسال…' })).toBeDisabled();
  release();
  await expect(page.getByRole('heading', { name: 'ایمیل خود را بررسی کنید' })).toBeVisible();
  await expect(page.getByRole('status')).toContainText('اگر ایمیل شما تأیید شده است، وارد شوید.');
  expect(calls).toBe(1);
  const resend = page.getByRole('button', { name: 'درخواست دوبارهٔ ایمیل تأیید' });
  await expect(resend).toBeDisabled();
  await expect(page.getByRole('timer')).toContainText('۶۰');
  await page.clock.runFor(1000);
  await expect(page.getByRole('timer')).toContainText('۵۹');
  await page.clock.fastForward(59000);
  await expect(resend).toBeEnabled();
  await resend.click();
  await expect(page.getByRole('timer')).toContainText('۶۰');
  await expect(resend).toBeDisabled();
  await page.clock.runFor(1000);
  await expect(page.getByRole('timer')).toContainText('۵۹');
});

test('standalone resend highlights invalid email, counts down after success and resets for the next accepted resend', async ({
  page,
}) => {
  let requests = 0;
  await page.route('**/api/v1/auth/verification-requests', (route) => {
    requests++;
    return route.fulfill({ status: 202, json: { ...authAccepted, retryAfter: 60 } });
  });
  await page.goto('/verification-request');
  const clockTime = new Date('2026-11-12T12:00:00Z');
  await page.clock.install({ time: clockTime });
  await page.clock.pauseAt(clockTime);
  const submit = page.getByRole('button', { name: 'درخواست ایمیل تازه', exact: true });
  await page.getByLabel('ایمیل', { exact: true }).fill('invalid');
  await submit.click();
  await expect(page.locator('#email')).toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('#email')).toHaveCSS('border-color', 'rgb(180, 35, 24)');
  expect(requests).toBe(0);
  await page.getByLabel('ایمیل', { exact: true }).fill('resend@example.test');
  await expect(page.locator('#email')).toHaveAttribute('aria-invalid', 'false');
  await submit.click();
  await expect(page.getByRole('timer')).toContainText('۶۰');
  await expect(submit).toBeDisabled();
  await page.clock.runFor(1000);
  await expect(page.getByRole('timer')).toContainText('۵۹');
  await page.clock.fastForward(59000);
  await expect(submit).toBeEnabled();
  await submit.click();
  await expect(page.getByRole('timer')).toContainText('۶۰');
  expect(requests).toBe(2);
});

test('resend respects longer server retry times and scopes the countdown to the normalized email', async ({
  page,
}) => {
  await page.route('**/api/v1/auth/verification-requests', (route) =>
    route.fulfill({ status: 429, headers: { 'Retry-After': '3600' }, json: { retryAfter: 3600 } }),
  );
  await page.goto('/verification-request');
  const clockTime = new Date('2026-11-12T12:00:00Z');
  await page.clock.install({ time: clockTime });
  await page.clock.pauseAt(clockTime);
  const email = page.getByLabel('ایمیل', { exact: true });
  const submit = page.getByRole('button', { name: 'درخواست ایمیل تازه', exact: true });
  await email.fill('hourly@example.test');
  await submit.click();
  await expect(page.getByRole('timer')).toContainText('۳٬۶۰۰');
  await page.clock.runFor(1000);
  await expect(page.getByRole('timer')).toContainText('۳٬۵۹۹');
  await email.fill(' HOURLY@example.test ');
  await expect(submit).toBeDisabled();
  await email.fill('other@example.test');
  await expect(submit).toBeEnabled();
  await expect(page.getByRole('status')).toHaveText('');
  await email.fill('hourly@example.test');
  await expect(submit).toBeDisabled();
  await page.clock.fastForward(3599000);
  await expect(submit).toBeEnabled();
  await expect(page.getByRole('timer')).toHaveCount(0);
});

test('welcome links to usable signup and offers the delivered authentication request entries', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page.getByRole('link', { name: 'ساخت حساب' })).toHaveAttribute('href', '/signup');
  await expect(page.getByText(guidance, { exact: true })).toBeVisible();
  await expect(page.locator('a[href="/signin"]')).toHaveCount(1);
  await expect(page.getByRole('link', { name: 'درخواست بازیابی رمز عبور' })).toHaveAttribute(
    'href',
    '/password/reset',
  );
});
