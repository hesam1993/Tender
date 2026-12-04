import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createDatabase } from '../../../packages/database/dist/index.js';
import { messages } from '../src/locales/fa-IR';

const origin = 'http://127.0.0.1:3000';

test('players retry lookups, confirm city changes, and repair an unavailable city', async ({
  page,
}) => {
  const databaseUrl = process.env.TEST_DATABASE_URL;
  const schemaFile = process.env.TENDER_E2E_SCHEMA_FILE;
  test.skip(!databaseUrl, 'Requires isolated real API fixture');
  if (!databaseUrl || !schemaFile) throw new Error('Isolated database required');
  const { schema } = JSON.parse(await readFile(schemaFile, 'utf8'));
  if (!/^signin_e2e_[a-f0-9]{32}$/.test(schema)) throw new Error('Unsafe schema');
  const url = new URL(databaseUrl);
  url.searchParams.set('options', `-csearch_path=${schema}`);
  const database = createDatabase(url.toString());
  const email = `location-browser-${randomUUID()}@example.test`;
  const post = (path: string, data: unknown) =>
    page.request.post(`/api/v1/auth/${path}`, { headers: { Origin: origin }, data });
  try {
    await database.pool.query(
      'TRUNCATE auth_signin_attempt,auth_signin_cooldown,auth_email_request',
    );
    expect((await post('sign-up', { email, password: 'Abcdef1!' })).status()).toBe(202);
    const job = (
      await database.pool.query('SELECT url FROM auth_mail_outbox WHERE recipient=$1', [email])
    ).rows[0];
    expect((await post('verify-email', { token: new URL(job.url).hash.slice(1) })).status()).toBe(
      202,
    );
  } finally {
    await database.close();
  }

  await page.goto('/signin');
  await page.getByLabel(messages.email, { exact: true }).fill(email);
  await page.getByLabel(messages.password, { exact: true }).fill('Abcdef1!');
  await page.getByRole('button', { name: messages.signin, exact: true }).click();
  await expect(page).toHaveURL('/account');

  const editor = page.getByRole('region', { name: messages.profileLocationTitle });
  const edit = editor.getByRole('button', { name: messages.profileLocationEdit });
  const save = editor.getByRole('button', { name: messages.profileLocationSave });
  const city = editor.getByLabel(messages.profileLocationCity, { exact: true });
  const neighborhood = editor.getByLabel(messages.profileLocationNeighborhood, { exact: true });
  await edit.click();
  await expect(neighborhood).toBeDisabled();

  await page.route('**/api/v1/profile/location/options?cityId=city-a', (route) => route.abort(), {
    times: 1,
  });
  await city.selectOption('city-a');
  await expect(editor.getByRole('alert')).toContainText(messages.profileLocationLoadFailed);
  await expect(save).toBeDisabled();
  await expect(city).toHaveValue('city-a');
  await editor.getByRole('button', { name: messages.profileLocationRetry }).click();
  await neighborhood.selectOption('area-a');
  await city.selectOption('city-b');
  await expect(editor.getByText(messages.profileLocationCityChanged)).toBeVisible();
  await city.selectOption('city-a');
  await neighborhood.selectOption('area-a');
  await page.route(
    '**/api/v1/profile/location',
    async (route) => {
      expect((await route.fetch()).status()).toBe(200);
      await route.abort();
    },
    { times: 1 },
  );
  await save.click();
  await expect(editor.getByText(messages.profileLocationSaved)).toBeVisible();
  await expect(edit).toBeFocused();

  await page.reload();
  await expect(editor.getByText('محله آزمایشی الف', { exact: true })).toBeVisible();
  await edit.click();
  await city.selectOption('city-b');
  await expect(neighborhood).toBeDisabled();
  await expect(editor.getByText(messages.profileLocationCityOnly)).toBeVisible();
  await save.click();
  const confirm = editor.getByRole('button', { name: messages.profileLocationConfirmation });
  await expect(confirm).toBeFocused();
  await editor.getByRole('button', { name: messages.profileLocationBackToEdit }).click();
  await expect(city).toHaveValue('city-b');
  await page.reload();
  await expect(editor.getByText('محله آزمایشی الف', { exact: true })).toBeVisible();

  await edit.click();
  await city.selectOption('city-b');
  await save.click();
  await confirm.click();
  await expect(editor.getByText(messages.profileLocationSaved)).toBeVisible();
  await page.reload();
  await expect(editor.getByText('شهر آزمایشی ب', { exact: true })).toBeVisible();
  await expect(editor.getByText(messages.profileLocationSavedCityOnly)).toBeVisible();
  await expect(editor.getByText('محله آزمایشی الف', { exact: true })).toHaveCount(0);

  // Arrange a previously valid city whose catalog record is no longer available.
  const repairDatabase = createDatabase(url.toString());
  try {
    await repairDatabase.pool.query(
      `UPDATE player_profile SET city_id = $1, city_label = $2
       WHERE user_id = (SELECT id FROM auth_user WHERE email = $3)`,
      ['retired-city', 'شهر قبلی', email],
    );
  } finally {
    await repairDatabase.close();
  }
  await page.reload();
  await expect(editor.getByText('شهر قبلی', { exact: true })).toBeVisible();
  await expect(editor.getByText(messages.profileLocationRepairCity)).toBeVisible();
  await edit.click();
  await expect(city).toHaveValue('');
  await expect(neighborhood).toBeDisabled();
  await expect(save).toBeDisabled();
  await city.selectOption('city-c');
  await neighborhood.selectOption('area-c');
  await save.click();
  await expect(editor.getByText('محله آزمایشی ج', { exact: true })).toBeVisible();
  await expect(editor.getByText('شهر قبلی', { exact: true })).toHaveCount(0);

  // A concurrent save refreshes the account summary without replacing an open draft.
  await edit.click();
  await city.selectOption('city-a');
  await neighborhood.selectOption('area-a');
  const { session } = await (await page.request.get('/api/v1/auth/current-session')).json();
  const apiHeaders = { Origin: origin, 'X-Tender-Session-Id': session.id };
  const latest = await (await page.request.get('/api/v1/profile', { headers: apiHeaders })).json();
  const otherSave = await page.request.patch('/api/v1/profile/location', {
    headers: apiHeaders,
    data: {
      version: latest.version,
      cityId: 'city-b',
      neighborhoodId: null,
      confirmNeighborhoodRemoval: true,
    },
  });
  expect(otherSave.status()).toBe(200);
  await save.click();
  await confirm.click();
  await expect(editor.getByText(messages.profileLocationConflict)).toBeVisible();
  await expect(neighborhood).toHaveValue('area-a');
  await editor.getByRole('button', { name: messages.profileLocationCancel }).click();
  await expect(edit).toBeFocused();
  await expect(editor.getByText('شهر آزمایشی ب', { exact: true })).toBeVisible();
});
