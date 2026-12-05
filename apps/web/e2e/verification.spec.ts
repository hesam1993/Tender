import { test, expect } from '@playwright/test';
import { messages } from '../src/locales/fa-IR';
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
  await expect(page.getByRole('heading', { name: messages.verifyEmail })).toBeVisible();
  expect(calls).toBe(0);
  await page.getByRole('button', { name: messages.confirmVerification }).click();
  await expect(page.getByRole('button', { name: messages.checking })).toBeDisabled();
  release();
  await expect(page.getByRole('status')).toContainText(messages.verificationSuccess);
  await expect(page).toHaveURL('/verify-email');
  await expect(page.locator('a[href="/signin"]')).toHaveCount(1);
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
  await page.getByRole('button', { name: messages.confirmVerification }).click();
  await expect(page.getByRole('status')).toContainText(messages.verificationInvalid);
  await expect(page.getByRole('link', { name: messages.requestFreshEmail })).toHaveAttribute(
    'href',
    '/verification-request',
  );
  await expect(page.locator('a[href="/signin"]')).toHaveCount(1);
  await expect(page).toHaveURL('/verify-email');
});
test('missing or malformed fragments show recovery without an API request', async ({ page }) => {
  let calls = 0;
  await page.route('**/api/v1/auth/verify-email', (route) => {
    calls++;
    return route.fulfill({ status: 202, json: { verified: false } });
  });
  await page.goto('/verify-email#malformed');
  await page.getByRole('button', { name: messages.confirmVerification }).click();
  await expect(page.getByRole('status')).toContainText(messages.verificationInvalid);
  expect(calls).toBe(0);
  await expect(page).toHaveURL('/verify-email');
});
test('verification preserves the link for retry after a network failure', async ({ page }) => {
  let calls = 0;
  await page.route('**/api/v1/auth/verify-email', async (route) => {
    calls++;
    expect(route.request().postDataJSON()).toEqual({ token });
    if (calls > 1) return route.fulfill({ status: 202, json: { verified: true } });
    return route.abort('failed');
  });
  await page.goto(`/verify-email#${token}`);
  await page.getByRole('button', { name: messages.confirmVerification }).click();
  await expect(page.getByRole('status')).toContainText(messages.verificationUnavailable);
  expect(new URL(page.url()).hash).toBe(`#${token}`);
  await page.getByRole('button', { name: messages.retryVerification }).click();
  await expect(page.getByRole('status')).toContainText(messages.verificationSuccess);
  expect(calls).toBe(2);
  await expect(page).toHaveURL('/verify-email');
});

test('verification recovery navigates to the real minimum fresh-link request form', async ({
  page,
}) => {
  await page.route('**/api/v1/auth/verify-email', (route) =>
    route.fulfill({ status: 202, json: { verified: false } }),
  );
  await page.goto(`/verify-email#${token}`);
  await page.getByRole('button', { name: messages.confirmVerification }).click();
  await page.getByRole('link', { name: messages.requestFreshEmail }).click();
  await expect(page).toHaveURL('/verification-request');
  await expect(page.getByLabel(messages.email, { exact: true })).toBeVisible();
  await expect(
    page.getByRole('button', { name: messages.requestFreshEmail, exact: true }),
  ).toBeVisible();
});
