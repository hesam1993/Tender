import { test, expect } from '@playwright/test';
import { passwordRecoveryAccepted } from '@tender/contracts';
const endpoint = '**/api/v1/auth/password-recovery-requests';
const title = 'درخواست بازیابی رمز عبور';
const button = 'درخواست ایمیل بازیابی';

test('recovery has real signup and sign-in entries before and after signup acceptance', async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/signin');
  await page.getByRole('link', { name: title, exact: true }).click();
  await expect(page).toHaveURL('/password/reset');
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
  await expect(page.getByLabel('ایمیل', { exact: true })).toHaveAttribute('dir', 'ltr');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.locator('input[type=password]')).toHaveCount(0);
  await expect(page).toHaveTitle('تندر');
  await page.screenshot({
    path: `/private/tmp/tender-recovery-${info.project.name}.png`,
    fullPage: true,
  });
  expect(errors).toEqual([]);
  await page.goto('/signup');
  await expect(page.getByRole('link', { name: title })).toHaveAttribute('href', '/password/reset');
  await page.route('**/api/v1/auth/sign-up', (route) =>
    route.fulfill({ status: 202, json: { status: 'accepted', message: 'accepted' } }),
  );
  await page.getByLabel('ایمیل', { exact: true }).fill('new@example.test');
  await page.getByLabel('رمز عبور', { exact: true }).fill('Abcdef1!');
  await page.getByRole('button', { name: 'ساخت حساب', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'ایمیل خود را بررسی کنید' })).toBeVisible();
  await page.getByRole('link', { name: title }).click();
  await expect(page.getByRole('button', { name: button })).toBeVisible();
});

test('recovery validates with focus/error correction and blocks duplicate pending submissions', async ({
  page,
}) => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let calls = 0;
  await page.route(endpoint, async (route) => {
    calls++;
    expect(route.request().postDataJSON()).toEqual({ email: 'known@example.test' });
    await gate;
    await route.fulfill({ status: 202, json: passwordRecoveryAccepted });
  });
  await page.goto('/password/reset');
  const email = page.getByLabel('ایمیل', { exact: true });
  await email.fill('bad');
  await page.getByRole('button', { name: button }).click();
  await expect(email).toBeFocused();
  await expect(email).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByText('نشانی ایمیل معتبر وارد کنید.', { exact: true })).toBeVisible();
  await email.fill(' KNOWN@EXAMPLE.TEST ');
  await expect(email).toHaveAttribute('aria-invalid', 'false');
  await page.getByRole('button', { name: button }).click();
  await expect(page.getByRole('button', { name: 'در حال ارسال…' })).toBeDisabled();
  await page.locator('form').dispatchEvent('submit');
  await expect.poll(() => calls).toBe(1);
  release();
  await expect(page.getByRole('status')).toContainText('اگر حسابی با این نشانی واجد شرایط باشد');
  await expect(page.getByRole('timer')).toContainText('۶۰');
  await expect(page.getByRole('button', { name: button })).toBeDisabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('recovery countdown follows server waits, normalization and visibility; changed address clears stale feedback', async ({
  page,
}) => {
  await page.route(endpoint, (route) =>
    route.fulfill({ status: 429, headers: { 'Retry-After': '3600' }, json: { retryAfter: 60 } }),
  );
  await page.goto('/password/reset');
  const now = new Date('2026-11-19T12:00:00Z');
  await page.clock.install({ time: now });
  await page.clock.pauseAt(now);
  const email = page.getByLabel('ایمیل', { exact: true });
  const submit = page.getByRole('button', { name: button });
  await email.fill('known@example.test');
  await submit.click();
  await expect(page.getByRole('timer')).toContainText('۳٬۶۰۰');
  await email.fill(' KNOWN@EXAMPLE.TEST ');
  await expect(submit).toBeDisabled();
  await page.clock.fastForward(1000);
  await expect(page.getByRole('timer')).toContainText('۳٬۵۹۹');
  await page.clock.setSystemTime(new Date(now.getTime() + 3590000));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(page.getByRole('timer')).toContainText('۱۰');
  await page.clock.setSystemTime(new Date(now.getTime() + 3601000));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(submit).toBeEnabled();
  await expect(page.getByRole('status')).toContainText('درخواست موقتاً محدود شده است.');
  await email.fill('other@example.test');
  await expect(page.getByRole('status')).toBeEmpty();
});

for (const failure of ['network', 'unavailable', 'malformed'] as const) {
  test(`recovery preserves email and permits retry after ${failure}`, async ({ page }) => {
    let calls = 0;
    await page.route(endpoint, (route) => {
      calls++;
      if (calls > 1) return route.fulfill({ status: 202, json: passwordRecoveryAccepted });
      if (failure === 'network') return route.abort('timedout');
      return route.fulfill({ status: failure === 'unavailable' ? 503 : 202, json: { bad: true } });
    });
    await page.goto('/password/reset');
    const email = page.getByLabel('ایمیل', { exact: true }),
      submit = page.getByRole('button', { name: button });
    await email.fill('recover@example.test');
    await submit.click();
    await expect(page.getByRole('status')).toContainText(
      failure === 'unavailable' ? 'درخواست انجام نشد' : 'ارتباط برقرار نشد',
    );
    await expect(email).toHaveValue('recover@example.test');
    await expect(submit).toBeEnabled();
    await submit.click();
    await expect(page.getByRole('status')).toContainText(
      'درخواست یا باز کردن ایمیل، رمز عبور را تغییر نمی‌دهد.',
    );
    await expect(submit).toBeDisabled();
  });
}
