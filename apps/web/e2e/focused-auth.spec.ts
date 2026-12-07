import { expect, test } from '@playwright/test';
import { messages } from '../src/locales/fa-IR';

test('sign-in starts with keyboard-accessible Back to the correct public entry', async ({
  page,
}, info) => {
  if (info.project.name === 'desktop') await page.setViewportSize({ width: 1440, height: 960 });
  await page.goto('/signin');
  const back = page.getByRole('link', { name: messages.authBack, exact: true });
  await expect(back).toBeVisible();
  await expect(page.getByRole('heading', { name: messages.signinTitle, level: 1 })).toBeVisible();
  await expect(page.getByText(messages.signinHelp)).toBeVisible();
  await page.screenshot({ path: info.outputPath('focused-signin.png'), fullPage: true });
  await expect(back).not.toBeFocused();
  await page.keyboard.press('Tab');
  await expect(back).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL('/');
  for (const [caller, source] of [
    ['/signup', 'signup'],
    ['/verification-request', 'verification'],
  ] as const) {
    await page.goto(caller);
    await page.getByRole('link', { name: messages.signin, exact: true }).click();
    await page.getByRole('link', { name: messages.signinRecovery, exact: true }).click();
    await expect(
      page.getByRole('heading', { name: messages.requestRecovery, level: 1 }),
    ).toBeVisible();
    await back.click();
    await expect(page).toHaveURL(`/signin?from=${source}`);
    await expect(back).toHaveAttribute('href', caller);
    await back.click();
    await expect(page).toHaveURL(caller);
  }
});

test('recovery returns to session-expired sign-in with a fresh form', async ({ page }, info) => {
  if (info.project.name === 'desktop') await page.setViewportSize({ width: 1440, height: 960 });
  const sessionSignin = '/signin?reason=session&returnTo=%2Faccount';
  await page.goto(sessionSignin);
  const email = page.getByLabel(messages.email, { exact: true });
  await expect(page.getByText(messages.sessionRecovery)).toBeVisible();
  await email.fill('player@example.test');
  await page.getByLabel(messages.password, { exact: true }).fill('Abcdef1!');
  const recovery = page.getByRole('link', { name: messages.signinRecovery, exact: true });
  await expect(recovery).toHaveAttribute('data-variant', 'outline');
  await recovery.click();
  await expect(page.getByRole('heading', { name: messages.requestRecovery })).toBeVisible();
  await expect(page.getByRole('link', { name: messages.authBack, exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath('focused-recovery.png'), fullPage: true });
  await page.getByRole('link', { name: messages.authBack, exact: true }).click();
  await expect(page).toHaveURL(sessionSignin);
  await expect(page.getByText(messages.sessionRecovery)).toBeVisible();
  await expect(email).toBeEmpty();
  await expect(page.getByLabel(messages.password, { exact: true })).toBeEmpty();
});

test('security settings put Back to Account before their task controls', async ({ page }, info) => {
  if (info.project.name === 'desktop') await page.setViewportSize({ width: 1440, height: 960 });
  for (const [path, title] of [
    ['/settings/password', messages.changePassword],
    ['/settings/sessions', messages.sessionSettings],
  ] as const) {
    await page.goto(path);
    const header = page.locator('main > header');
    const back = header.getByRole('link', { name: messages.backAccount, exact: true });
    await expect(header.getByRole('heading', { name: title, level: 1 })).toBeVisible();
    await page.screenshot({
      path: info.outputPath(`focused-${path.split('/').at(-1)}.png`),
      fullPage: true,
    });
    await expect(back).not.toBeFocused();
    await page.keyboard.press('Tab');
    await expect(back).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL('/account');
  }
});
