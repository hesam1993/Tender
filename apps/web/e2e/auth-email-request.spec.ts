import { test, expect } from '@playwright/test';

for (const flow of ['signup', 'verification'] as const) {
  test(`${flow} preserves accepted fallback for malformed legacy replies`, async ({ page }) => {
    const path = flow === 'signup' ? '/signup' : '/verification-request';
    const endpoint = flow === 'signup' ? 'sign-up' : 'verification-requests';
    await page.route(`**/api/v1/auth/${endpoint}`, (route) =>
      route.fulfill({ status: 202, json: { bad: true } }),
    );
    await page.goto(path);
    const now = new Date('2026-12-02T10:00:00Z');
    await page.clock.install({ time: now });
    await page.clock.pauseAt(now);
    await page.getByLabel('ایمیل', { exact: true }).fill('legacy@example.test');
    if (flow === 'signup') await page.getByLabel('رمز عبور', { exact: true }).fill('Abcdef1!');
    await page
      .getByRole('button', {
        name: flow === 'signup' ? 'ساخت حساب' : 'درخواست ایمیل تازه',
        exact: true,
      })
      .click();
    await expect(page.getByRole('status')).toContainText('اگر این نشانی واجد شرایط باشد');
    await expect(page.getByRole('timer')).toContainText('۶۰');
    const retry = page.getByRole('button', {
      name: flow === 'signup' ? 'درخواست دوبارهٔ ایمیل تأیید' : 'درخواست ایمیل تازه',
      exact: true,
    });
    await expect(retry).toBeDisabled();
    await page.clock.fastForward(60000);
    await expect(retry).toBeEnabled();
  });
}
