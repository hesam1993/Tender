import { test, expect } from '@playwright/test';
import { messages } from '../src/locales/fa-IR';
import { passwordRecoveryAccepted } from '@tender/contracts';
const endpoint = '**/api/v1/auth/password-recovery-requests';
const title = messages.requestRecovery;
const button = messages.requestRecoveryEmail;

test('recovery has working Back and account links from each caller', async ({ page }, info) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/signin');
  await page.getByRole('link', { name: messages.signinRecovery, exact: true }).click();
  await expect(page).toHaveURL('/password/reset?from=signin');
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
  await expect(page.getByLabel(messages.email, { exact: true })).toHaveAttribute('dir', 'ltr');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.locator('input[type=password]')).toHaveCount(0);
  await expect(page).toHaveTitle(messages.brand);
  await page.screenshot({
    path: info.outputPath('tender-recovery.png'),
    fullPage: true,
  });
  expect(errors).toEqual([]);
  const back = page.getByRole('link', { name: messages.authBack, exact: true });
  await back.click();
  await expect(page).toHaveURL('/signin');
  for (const caller of ['/', '/verification-request']) {
    await page.goto(caller);
    await page.getByRole('link', { name: title, exact: true }).click();
    await back.click();
    await expect(page).toHaveURL(caller);
  }
  await page.goto('/signup');
  await expect(page.getByRole('link', { name: title })).toHaveAttribute(
    'href',
    '/password/reset?from=signup',
  );
  await page.route('**/api/v1/auth/sign-up', (route) =>
    route.fulfill({ status: 202, json: { status: 'accepted', message: 'accepted' } }),
  );
  await page.getByLabel(messages.email, { exact: true }).fill('new@example.test');
  await page.getByLabel(messages.password, { exact: true }).fill('Abcdef1!');
  await page.getByRole('button', { name: messages.signup, exact: true }).click();
  await expect(page.getByRole('heading', { name: messages.checkEmail })).toBeVisible();
  await page.getByRole('button', { name: messages.authBack, exact: true }).click();
  await page.getByRole('link', { name: title }).click();
  await expect(page.getByRole('button', { name: button })).toBeVisible();
  await expect(page.getByRole('link', { name: messages.signin, exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: messages.signup, exact: true })).toBeVisible();
  await page.route(endpoint, (route) =>
    route.fulfill({ status: 202, json: passwordRecoveryAccepted }),
  );
  await page.getByLabel(messages.email, { exact: true }).fill('new@example.test');
  await page.getByRole('button', { name: button }).click();
  await expect(page.getByRole('heading', { name: messages.checkEmail, level: 1 })).toBeFocused();
  await expect(page.getByRole('link', { name: messages.recoveryReturnToSignin })).toHaveAttribute(
    'href',
    '/signin',
  );
  await back.click();
  await expect(page).toHaveURL('/signup');
  await expect(page.getByLabel(messages.email, { exact: true })).toBeEmpty();
});

test('recovery validates with focus/error correction and blocks duplicate pending submissions', async ({
  page,
}, info) => {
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
  if (info.project.name === 'desktop') await page.setViewportSize({ width: 1440, height: 960 });
  await page.goto('/password/reset');
  const historyLength = await page.evaluate(() => history.length);
  const email = page.getByLabel(messages.email, { exact: true });
  await email.fill('bad');
  await page.getByRole('button', { name: button }).click();
  await expect(email).toBeFocused();
  await expect(email).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByText(messages.invalidEmail, { exact: true })).toBeVisible();
  await email.fill(' KNOWN@EXAMPLE.TEST ');
  await expect(email).toHaveAttribute('aria-invalid', 'false');
  await page.getByRole('button', { name: button }).click();
  await expect(page.getByRole('button', { name: messages.sending })).toBeDisabled();
  await page.locator('form').dispatchEvent('submit');
  await expect.poll(() => calls).toBe(1);
  release();
  await expect(page.getByRole('heading', { name: messages.checkEmail, level: 1 })).toBeFocused();
  await expect(page.getByText(messages.recoveryAccepted, { exact: true })).toBeVisible();
  await expect(page.locator('[data-slot="tennis-court"]')).toBeVisible();
  await expect(email).toHaveCount(0);
  await expect(page.getByText(/known@example\.test/i)).toHaveCount(0);
  expect(await page.evaluate(() => history.length)).toBe(historyLength);
  await page.screenshot({ path: info.outputPath('recovery-confirmation.png'), fullPage: true });
  await page.getByRole('button', { name: messages.editOrRetryRecovery }).click();
  await expect(email).toBeFocused();
  await expect(email).toHaveValue('KNOWN@EXAMPLE.TEST');
  await expect(page.getByRole('timer')).toBeVisible();
  await expect(page.getByRole('button', { name: button })).toBeDisabled();
  expect(calls).toBe(1);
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
  const email = page.getByLabel(messages.email, { exact: true });
  const submit = page.getByRole('button', { name: button });
  await email.fill('known@example.test');
  await submit.click();
  await expect(page.getByRole('timer')).toContainText(messages.retryCountdown(3600));
  await email.fill(' KNOWN@EXAMPLE.TEST ');
  await expect(submit).toBeDisabled();
  await page.clock.fastForward(1000);
  await expect(page.getByRole('timer')).toContainText(messages.retryCountdown(3599));
  await page.clock.setSystemTime(new Date(now.getTime() + 3590000));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(page.getByRole('timer')).toContainText(messages.retryCountdown(10));
  await page.clock.setSystemTime(new Date(now.getTime() + 3601000));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(submit).toBeEnabled();
  await expect(page.getByRole('status')).toContainText(messages.requestLimited);
  await email.fill('other@example.test');
  await expect(page.getByRole('status')).toBeEmpty();
});

test('recovery preserves email and permits retry after a network failure', async ({ page }) => {
  let calls = 0;
  await page.route(endpoint, (route) => {
    calls++;
    if (calls > 1) return route.fulfill({ status: 202, json: passwordRecoveryAccepted });
    return route.abort('timedout');
  });
  await page.goto('/password/reset');
  const email = page.getByLabel(messages.email, { exact: true }),
    submit = page.getByRole('button', { name: button });
  await email.fill('recover@example.test');
  await submit.click();
  await expect(page.getByRole('status')).toContainText(messages.connectionFailed);
  await expect(email).toHaveValue('recover@example.test');
  await expect(submit).toBeEnabled();
  await submit.click();
  await expect(page.getByText(messages.recoveryAccepted, { exact: true })).toBeVisible();
  await expect(submit).toHaveCount(0);
});
