import { test, expect } from '@playwright/test';
import { authAccepted } from '@tender/contracts';
import { messages } from '../src/locales/fa-IR';

test('signup verification request offers real resend help, pending protection and accepted countdown reset', async ({
  page,
}) => {
  await page.route('**/api/v1/auth/sign-up', (route) =>
    route.fulfill({ status: 202, json: { ...authAccepted, retryAfter: 60 } }),
  );
  let release!: () => void;
  let requests = 0;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/api/v1/auth/verification-requests', async (route) => {
    requests++;
    expect(route.request().postDataJSON()).toEqual({ email: 'known@example.test' });
    await gate;
    await route.fulfill({ status: 202, json: { ...authAccepted, retryAfter: 60 } });
  });
  await page.goto('/signup');
  const now = new Date('2026-11-12T12:00:00Z');
  await page.clock.install({ time: now });
  await page.clock.pauseAt(now);
  const email = page.getByLabel(messages.email, { exact: true });
  const password = page.getByLabel(messages.password, { exact: true });
  const signup = page.getByRole('button', { name: messages.signup, exact: true });
  await email.fill('known@example.test');
  await password.fill('Abcdef1!');
  await signup.click();
  await expect(page.getByText(messages.verificationMailHelp, { exact: true })).toBeVisible();
  const resend = page.getByRole('button', { name: messages.resendVerification });
  await expect(resend).toBeDisabled();
  await page.clock.fastForward(60000);
  await resend.click();
  await expect(page.getByRole('button', { name: messages.sending })).toBeDisabled();
  expect(requests).toBe(1);
  release();
  await expect(page.getByRole('timer')).toContainText(messages.retryCountdown(60));
  await expect(resend).toBeDisabled();
  await expect(page.getByRole('status')).toContainText(messages.verificationResendAccepted);
  await page.reload();
  await expect(email).toBeEmpty();
  await expect(page.getByRole('heading', { name: messages.checkEmail, level: 1 })).toHaveCount(0);
  await email.fill('known@example.test');
  await password.fill('Abcdef1!');
  await signup.click();
  await expect(page.getByRole('heading', { name: messages.checkEmail, level: 1 })).toBeFocused();
  await page.getByRole('link', { name: messages.signin, exact: true }).click();
  await expect(page).toHaveURL('/signin');
  await page.getByRole('link', { name: messages.authBack, exact: true }).click();
  await expect(page).toHaveURL('/');
});

test('verification-error recovery reaches the working form, preserves email after failure and permits retry', async ({
  page,
}) => {
  await page.route('**/api/v1/auth/verify-email', (route) =>
    route.fulfill({ status: 202, json: { verified: false } }),
  );
  let requests = 0;
  await page.route('**/api/v1/auth/verification-requests', (route) => {
    requests++;
    return requests === 1
      ? route.abort('failed')
      : route.fulfill({ status: 202, json: { ...authAccepted, retryAfter: 60 } });
  });
  await page.goto('/verify-email#' + 'A'.repeat(43));
  await expect(page.getByText(messages.verificationMailHelp, { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'ادامه و تأیید ایمیل' }).click();
  await expect(page.getByText(messages.verificationMailHelp, { exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'درخواست ایمیل تازه' }).click();
  await expect(page).toHaveURL('/verification-request');
  await expect(page.getByText(messages.verificationMailHelp, { exact: true })).toBeVisible();
  await expect(page.locator('a[href="/signin?from=verification"]')).toHaveCount(1);
  const email = page.getByLabel('ایمیل', { exact: true });
  await email.fill('recover@example.test');
  const submit = page.getByRole('button', { name: 'درخواست ایمیل تازه', exact: true });
  await submit.click();
  await expect(page.getByRole('status')).toContainText('ارتباط برقرار نشد');
  await expect(email).toHaveValue('recover@example.test');
  await expect(submit).toBeEnabled();
  await submit.click();
  await expect(page.getByRole('status')).toContainText('اگر ایمیل شما تأیید شده است، وارد شوید.');
  await expect(submit).toBeDisabled();
  expect(requests).toBe(2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('resend countdown resynchronizes from elapsed wall time on visibility recovery', async ({
  page,
}) => {
  await page.route('**/api/v1/auth/verification-requests', (route) =>
    route.fulfill({ status: 202, json: { ...authAccepted, retryAfter: 60 } }),
  );
  await page.goto('/verification-request');
  const now = new Date('2026-11-12T12:00:00Z');
  await page.clock.install({ time: now });
  await page.clock.pauseAt(now);
  await page.getByLabel('ایمیل', { exact: true }).fill('visible@example.test');
  const submit = page.getByRole('button', { name: 'درخواست ایمیل تازه', exact: true });
  await submit.click();
  await expect(page.getByRole('timer')).toContainText('۶۰');
  await page.clock.setSystemTime(new Date(now.getTime() + 45000));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(page.getByRole('timer')).toContainText('۱۵');
  await expect(submit).toBeDisabled();
  await page.clock.setSystemTime(new Date(now.getTime() + 61000));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(page.getByRole('timer')).toHaveCount(0);
  await expect(submit).toBeEnabled();
});
