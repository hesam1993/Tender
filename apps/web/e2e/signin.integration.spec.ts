import { test, expect } from '@playwright/test';
test('real browser sign-in persists the secure HttpOnly session through the same-origin proxy', async ({
  page,
  context,
}) => {
  test.skip(!process.env.TEST_DATABASE_URL, 'Requires the isolated real API fixture');
  await page.goto('/signin');
  await page.getByLabel('ایمیل', { exact: true }).fill('browser-session@example.test');
  await page.getByLabel('رمز عبور', { exact: true }).fill('Abcdef1!');
  await page.getByRole('button', { name: 'ورود', exact: true }).click();
  await expect(page).toHaveURL('/account');
  await expect(page.getByText('browser-session@example.test', { exact: true })).toBeVisible();
  const cookies = await context.cookies();
  const session = cookies.find((cookie) => cookie.name.endsWith('session_token'));
  expect(session).toBeDefined();
  expect(session?.httpOnly).toBe(true);
  expect(session?.secure).toBe(true);
  expect(session?.sameSite).toBe('Lax');
  expect(session?.expires).toBeGreaterThan(Date.now() / 1000 + 29 * 86400);
  expect(await page.evaluate(() => document.cookie)).not.toContain('session_token');
  await page.reload();
  await expect(page.getByText('browser-session@example.test', { exact: true })).toBeVisible();
  const current = await page.request.get('/api/v1/auth/current-session');
  expect(current.status()).toBe(200);
  expect((await current.json()).user.email).toBe('browser-session@example.test');
});
