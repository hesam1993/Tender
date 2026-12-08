import { test, expect, type Locator } from '@playwright/test';
import { authAccepted } from '@tender/contracts';
import { messages } from '../src/locales/fa-IR';
const guidance =
  'اگر حساب تأییدشده دارید، وارد شوید. برای تکمیل تأیید ایمیل می‌توانید پیوند تازه درخواست کنید. برای دریافت راهنمای بازیابی رمز عبور می‌توانید درخواست بدهید.';

test('welcome and signup share the RTL public layout and working entry actions', async ({
  page,
}, info) => {
  const desktop = info.project.name === 'desktop';
  if (desktop) await page.setViewportSize({ width: 1440, height: 960 });
  const header = page.getByRole('banner');
  const heading = page.getByRole('heading', { name: messages.welcomeTitle, level: 1 });
  const court = page.locator('[data-slot="tennis-court"]');
  const welcomeAction = page.getByRole('link', { name: messages.signup, exact: true });

  async function expectCourtPlacement(control: Locator) {
    await expect(court).toBeVisible();
    await expect(court).toHaveAttribute('aria-hidden', 'true');
    await expect(heading).toHaveCSS('font-size', desktop ? '64px' : '36px');
    await expect(heading).toHaveCSS('line-height', desktop ? '70px' : '40px');
    await expect(heading).toHaveCSS('font-weight', '600');
    const headlineBox = (await heading.boundingBox())!;
    const courtBox = (await court.boundingBox())!;
    const controlBox = (await control.boundingBox())!;
    if (desktop) {
      expect(courtBox.x + courtBox.width).toBeLessThanOrEqual(headlineBox.x);
      expect(courtBox.x + courtBox.width).toBeLessThanOrEqual(controlBox.x);
    } else {
      expect(headlineBox.y + headlineBox.height).toBeLessThan(courtBox.y);
      expect(courtBox.y + courtBox.height).toBeLessThan(controlBox.y);
    }
  }

  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.locator('html')).toHaveAttribute('lang', 'fa-IR');
  await expect(header.getByText(messages.brand, { exact: true })).toBeVisible();
  await expect(header.getByRole('link', { name: messages.signin })).toBeVisible();
  await expect(page.getByText(messages.accountAccessGuidance, { exact: true })).toBeVisible();
  await expect(page.getByText(messages.welcomeTagline, { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: messages.requestRecovery })).toHaveAttribute(
    'href',
    '/password/reset?from=welcome',
  );
  await expect(page.getByRole('textbox', { name: messages.email })).toHaveCount(0);
  await expect(welcomeAction).toBeVisible();
  await expectCourtPlacement(welcomeAction);
  await page.screenshot({ path: info.outputPath('tender-welcome.png'), fullPage: true });
  await welcomeAction.click();
  await expect(page).toHaveURL('/signup');
  const email = page.getByRole('textbox', { name: messages.email });
  await expect(email).toBeVisible();
  await expect(email).toHaveAttribute('autocomplete', 'email');
  await expect(page.getByLabel(messages.password, { exact: true })).toHaveAttribute(
    'autocomplete',
    'new-password',
  );
  await expect(page.getByRole('heading', { name: messages.signupTitle, level: 2 })).toBeVisible();
  const submit = page.getByRole('button', { name: messages.signup, exact: true });
  const memberLink = page.getByRole('link', { name: messages.signupReturningMember });
  for (const control of [submit, memberLink]) {
    await expect(control).toHaveCSS('font-size', '14px');
    await expect(control).toHaveCSS('line-height', '20px');
    await expect(control).toHaveCSS('font-weight', '600');
    await expect(control).toHaveCSS('height', '48px');
  }
  await expect(memberLink).toHaveCSS('border-top-color', 'rgb(101, 115, 107)');
  await submit.focus();
  await page.keyboard.press('Tab');
  await expect(memberLink).toBeFocused();
  await expect(memberLink).toHaveCSS('box-shadow', /rgb\(35, 91, 67\).*3px/);
  await memberLink.blur();
  await expect(page.getByRole('link', { name: messages.signupReturningMember })).toHaveAttribute(
    'href',
    '/signin?from=signup',
  );
  await expect(page.getByRole('link', { name: messages.requestRecovery })).toHaveAttribute(
    'href',
    '/password/reset?from=signup',
  );
  await expect(page.getByRole('link', { name: messages.requestVerification })).toHaveAttribute(
    'href',
    '/verification-request',
  );
  await expectCourtPlacement(email);
  await page.screenshot({ path: info.outputPath('tender-signup-layout.png'), fullPage: true });
  await header.getByRole('link', { name: messages.brand }).click();
  await expect(page).toHaveURL('/');
  await header.getByRole('link', { name: messages.signin }).click();
  await expect(page).toHaveURL('/signin');
});

test('Persian signup validates fields, focuses errors and toggles password visibility', async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/signup');
  await expect(page).toHaveTitle('تندر');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.locator('html')).toHaveAttribute('lang', 'fa-IR');
  await expect(page.getByRole('heading', { name: messages.signupTitle })).toBeVisible();
  await expect(page.getByText(guidance, { exact: true })).toBeVisible();
  await expect(page.locator('a[href="/signin?from=signup"]')).toHaveCount(2);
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
    path: info.outputPath('tender-signup.png'),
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

test('signup confirmation takes focus and keeps resend feedback and its countdown', async ({
  page,
}, info) => {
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
  let resends = 0;
  await page.route('**/api/v1/auth/verification-requests', (route) => {
    resends++;
    if (resends === 1) return route.abort('failed');
    return route.fulfill({
      status: 429,
      headers: { 'Retry-After': '60' },
      json: { retryAfter: 60 },
    });
  });
  if (info.project.name === 'desktop') await page.setViewportSize({ width: 1440, height: 960 });
  await page.goto('/signup');
  const historyLength = await page.evaluate(() => history.length);
  const clockTime = new Date('2026-11-12T12:00:00Z');
  await page.clock.install({ time: clockTime });
  await page.clock.pauseAt(clockTime);
  await page.getByLabel(messages.email, { exact: true }).fill('accepted@example.test');
  await page.getByLabel(messages.password, { exact: true }).fill('Abcdef1!');
  await page.getByRole('button', { name: messages.signup, exact: true }).click();
  await expect(page.getByRole('button', { name: messages.sending })).toBeDisabled();
  release();
  const confirmation = page.getByRole('heading', { name: messages.checkEmail, level: 1 });
  await expect(confirmation).toBeFocused();
  await expect(page).toHaveURL('/signup');
  expect(await page.evaluate(() => history.length)).toBe(historyLength);
  await expect(page.getByRole('heading', { name: messages.welcomeTitle })).toHaveCount(0);
  await expect(page.locator('[data-slot="tennis-court"]')).toBeVisible();
  await expect(page.getByText(messages.signupConfirmationAccepted, { exact: true })).toBeVisible();
  await expect(page.getByText('accepted@example.test', { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: messages.signin, exact: true })).toHaveAttribute(
    'href',
    '/signin',
  );
  await page.screenshot({ path: info.outputPath('signup-confirmation.png'), fullPage: true });
  expect(calls).toBe(1);
  const resend = page.getByRole('button', { name: messages.resendVerification });
  await expect(resend).toBeDisabled();
  await expect(page.getByRole('timer')).toContainText(messages.retryCountdown(60));
  await page.clock.runFor(1000);
  await expect(page.getByRole('timer')).toContainText(messages.retryCountdown(59));
  await page.clock.fastForward(59000);
  await expect(resend).toBeEnabled();
  await resend.click();
  await expect(page.getByRole('status')).toContainText(messages.networkFailed);
  await expect(confirmation).toBeVisible();
  await expect(page.getByText('accepted@example.test', { exact: true })).toBeVisible();
  await resend.click();
  await expect(page.getByRole('timer')).toContainText(messages.retryCountdown(60));
  await expect(resend).toBeDisabled();
  await page.clock.runFor(1000);
  await expect(page.getByRole('timer')).toContainText(messages.retryCountdown(59));
  await page.getByRole('button', { name: messages.authBack, exact: true }).click();
  const email = page.getByLabel(messages.email, { exact: true });
  await expect(email).toBeFocused();
  await expect(email).toHaveValue('accepted@example.test');
  await expect(page.getByLabel(messages.password, { exact: true })).toBeEmpty();
  await expect(page.getByRole('button', { name: messages.signup, exact: true })).toBeDisabled();
  await page.reload();
  await expect(email).toBeEmpty();
  await expect(confirmation).toHaveCount(0);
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
