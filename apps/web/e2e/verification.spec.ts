import { test, expect } from '@playwright/test';
const token = 'A'.repeat(43);

test('a fresh browser confirms the link explicitly, prevents repeat submits and gives truthful guidance without auto-login', async ({
  page,
  context,
}) => {
  let calls = 0;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/api/v1/auth/verify-email', async (route) => {
    calls++;
    expect(route.request().method()).toBe('POST');
    expect(route.request().postDataJSON()).toEqual({ token });
    await gate;
    await route.fulfill({ status: 202, json: { verified: true } });
  });
  await page.goto(`/verify-email?callbackURL=https://example.invalid/#${token}`);
  await expect(page.getByRole('heading', { name: 'تأیید ایمیل' })).toBeVisible();
  expect(calls).toBe(0);
  await page.getByRole('button', { name: 'ادامه و تأیید ایمیل' }).click();
  await expect(page.getByRole('button', { name: 'در حال بررسی…' })).toBeDisabled();
  release();
  await expect(page.getByRole('status')).toContainText('ایمیل تأیید شد');
  await expect(page).toHaveURL('/verify-email');
  await expect(page.getByRole('status')).toContainText('ورود به حساب هنوز در دسترس نیست');
  await expect(page.locator('a[href="/signin"]')).toHaveCount(0);
  expect(await context.cookies()).toEqual([]);
  expect(calls).toBe(1);
});
test('an invalid/expired/replaced/used link offers recovery and safe already-verified guidance', async ({
  page,
}) => {
  await page.route('**/api/v1/auth/verify-email', (route) =>
    route.fulfill({ status: 202, json: { verified: false } }),
  );
  await page.goto(`/verify-email#${token}`);
  await page.getByRole('button', { name: 'ادامه و تأیید ایمیل' }).click();
  await expect(page.getByRole('status')).toContainText('این پیوند معتبر نیست');
  await expect(page.getByRole('status')).toContainText('اگر ایمیل شما قبلاً تأیید شده است');
  await expect(page.getByRole('link', { name: 'درخواست ایمیل تازه' })).toHaveAttribute(
    'href',
    '/verification-request',
  );
  await expect(page.getByRole('status')).toContainText('ورود به حساب هنوز در دسترس نیست');
  await expect(page.locator('a[href="/signin"]')).toHaveCount(0);
  await expect(page).toHaveURL('/verify-email');
});
test('missing or malformed fragments show recovery without an API request', async ({ page }) => {
  let calls = 0;
  await page.route('**/api/v1/auth/verify-email', (route) => {
    calls++;
    return route.fulfill({ status: 202, json: { verified: false } });
  });
  await page.goto('/verify-email#malformed');
  await page.getByRole('button', { name: 'ادامه و تأیید ایمیل' }).click();
  await expect(page.getByRole('status')).toContainText('این پیوند معتبر نیست');
  expect(calls).toBe(0);
  await expect(page).toHaveURL('/verify-email');
});
for (const failure of ['network', 'unavailable', 'malformed'] as const) {
  test(`verification ${failure} failure preserves the link for retry without granting success`, async ({
    page,
  }) => {
    let calls = 0;
    await page.route('**/api/v1/auth/verify-email', async (route) => {
      calls++;
      expect(route.request().postDataJSON()).toEqual({ token });
      if (calls > 1) return route.fulfill({ status: 202, json: { verified: true } });
      if (failure === 'network') return route.abort('failed');
      return route.fulfill({
        status: failure === 'unavailable' ? 503 : 202,
        json: failure === 'unavailable' ? {} : { verified: 'true' },
      });
    });
    await page.goto(`/verify-email#${token}`);
    await page.getByRole('button', { name: 'ادامه و تأیید ایمیل' }).click();
    await expect(page.getByRole('status')).toContainText('ارتباط برقرار نشد');
    expect(new URL(page.url()).hash).toBe(`#${token}`);
    await page.getByRole('button', { name: 'تلاش دوباره برای تأیید' }).click();
    await expect(page.getByRole('status')).toContainText('ایمیل تأیید شد');
    expect(calls).toBe(2);
    await expect(page).toHaveURL('/verify-email');
  });
}

test('verification recovery navigates to the real minimum fresh-link request form', async ({
  page,
}) => {
  await page.route('**/api/v1/auth/verify-email', (route) =>
    route.fulfill({ status: 202, json: { verified: false } }),
  );
  await page.goto(`/verify-email#${token}`);
  await page.getByRole('button', { name: 'ادامه و تأیید ایمیل' }).click();
  await page.getByRole('link', { name: 'درخواست ایمیل تازه' }).click();
  await expect(page).toHaveURL('/verification-request');
  await expect(page.getByLabel('ایمیل', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'درخواست ایمیل تازه', exact: true })).toBeVisible();
});
