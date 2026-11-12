import { test, expect } from '@playwright/test';
import { authAccepted } from '@tender/contracts';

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
  await page.getByRole('button', { name: 'ساخت حساب', exact: true }).click();
  await expect(page.locator('#email-error')).toBeVisible();
  await expect(page.getByLabel('ایمیل', { exact: true })).toBeFocused();
  await page.getByLabel('ایمیل', { exact: true }).fill('browser@example.test');
  await page.getByLabel('رمز عبور', { exact: true }).fill('short');
  await page.getByRole('button', { name: 'ساخت حساب', exact: true }).click();
  await expect(page.locator('#password-error')).toBeVisible();
  await expect(page.getByLabel('رمز عبور', { exact: true })).toBeFocused();
  await page.getByLabel('رمز عبور', { exact: true }).fill('Abcdef1!');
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
  await page.getByLabel('ایمیل', { exact: true }).fill('accepted@example.test');
  await page.getByLabel('رمز عبور', { exact: true }).fill('Abcdef1!');
  await page.getByRole('button', { name: 'ساخت حساب', exact: true }).click();
  await expect(page.getByRole('button', { name: 'در حال ارسال…' })).toBeDisabled();
  release();
  await expect(page.getByRole('heading', { name: 'ایمیل خود را بررسی کنید' })).toBeVisible();
  await expect(page.getByRole('status')).toContainText(authAccepted.message);
  expect(calls).toBe(1);
  await page.getByRole('button', { name: 'درخواست دوبارهٔ ایمیل تأیید' }).click();
  await expect(page.getByRole('status')).toContainText('۶۰');
});
