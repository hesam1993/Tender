import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createDatabase } from '../../../packages/database/dist/index.js';
import { messages } from '../src/locales/fa-IR';

const tehran = 'ir-tehran';
const tajrish = 'ir-tehran-r8321845';
const shiraz = 'ir-shiraz';
const maaliAbad = 'ir-shiraz-r10054981';
const cityOnlyLabel = 'شهر آزمایشی';

test('players retry lookups, confirm city changes, and repair an unavailable city', async ({
  page,
  baseURL,
}) => {
  const databaseUrl = process.env.TEST_DATABASE_URL;
  const schemaFile = process.env.TENDER_E2E_SCHEMA_FILE;
  test.skip(!databaseUrl, 'Requires isolated real API fixture');
  if (!databaseUrl || !schemaFile || !baseURL) throw new Error('Isolated database required');
  const { schema } = JSON.parse(await readFile(schemaFile, 'utf8'));
  if (!/^signin_e2e_[a-f0-9]{32}$/.test(schema)) throw new Error('Unsafe schema');
  const url = new URL(databaseUrl);
  url.searchParams.set('options', `-csearch_path=${schema}`);
  const cityOnly = `city-only-${randomUUID()}`;
  const database = createDatabase(url.toString());
  const email = `location-browser-${randomUUID()}@example.test`;
  const post = (path: string, data: unknown) =>
    page.request.post(`/api/v1/auth/${path}`, { headers: { Origin: baseURL }, data });
  try {
    await database.pool.query(
      'INSERT INTO catalog_city (id, label, search_key) VALUES ($1, $2, $3)',
      [cityOnly, cityOnlyLabel, cityOnlyLabel],
    );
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
  await expect(neighborhood).toHaveCSS('opacity', '0.5');
  for (const select of [city, neighborhood]) {
    await expect(select).toHaveCSS('height', '48px');
    await expect(select).toHaveCSS('border-top-right-radius', '8px');
  }
  await expect(city.locator('option[value^="ir-"]')).toHaveCount(5);
  await expect(
    editor.getByRole('link', { name: messages.profileLocationAttribution }),
  ).toBeVisible();
  for (const id of ['ir-isfahan', 'ir-karaj', 'ir-mashhad', shiraz, tehran]) {
    await expect(city.locator(`option[value="${id}"]`)).toHaveCount(1);
  }

  const { session } = await (await page.request.get('/api/v1/auth/current-session')).json();
  const apiHeaders = { Origin: baseURL, 'X-Tender-Session-Id': session.id };
  const invalid = await page.request.patch('/api/v1/profile/location', {
    headers: apiHeaders,
    data: { version: 0, cityId: tehran, neighborhoodId: maaliAbad },
  });
  expect(invalid.status()).toBe(400);

  await page.route(
    `**/api/v1/profile/location/options?cityId=${tehran}`,
    (route) => route.abort(),
    {
      times: 1,
    },
  );
  await city.selectOption(tehran);
  await expect(editor.getByRole('alert')).toContainText(messages.profileLocationLoadFailed);
  await expect(save).toBeDisabled();
  await expect(city).toHaveValue(tehran);
  await editor.getByRole('button', { name: messages.profileLocationRetry }).click();
  await expect(neighborhood.locator('option[value^="ir-tehran-"]')).toHaveCount(508);
  await expect(save).toBeDisabled();
  await neighborhood.selectOption(tajrish);
  await city.selectOption(cityOnly);
  await expect(editor.getByText(messages.profileLocationCityChanged)).toBeVisible();
  await expect(editor.getByRole('alert')).toContainText(messages.profileLocationLoadFailed);
  await expect(save).toBeDisabled();
  await city.selectOption(tehran);
  await neighborhood.selectOption(tajrish);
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

  const setCityState = async ({ reviewed, retired }: { reviewed: boolean; retired: boolean }) => {
    const db = createDatabase(url.toString());
    try {
      await db.pool.query(
        'UPDATE catalog_city SET neighborhoods_reviewed = $2, retired_at = CASE WHEN $3 THEN now() END WHERE id = $1',
        [cityOnly, reviewed, retired],
      );
    } finally {
      await db.close();
    }
  };
  await setCityState({ reviewed: true, retired: false });
  await page.reload();
  await expect(editor.getByText('تجریش', { exact: true })).toBeVisible();
  await edit.click();
  await city.selectOption(cityOnly);
  await expect(neighborhood).toBeDisabled();
  await expect(editor.getByText(messages.profileLocationCityOnly)).toBeVisible();
  await save.click();
  const confirm = editor.getByRole('button', { name: messages.profileLocationConfirmation });
  await expect(confirm).toBeFocused();
  await editor.getByRole('button', { name: messages.profileLocationBackToEdit }).click();
  await expect(city).toHaveValue(cityOnly);
  await page.reload();
  await expect(editor.getByText('تجریش', { exact: true })).toBeVisible();

  await edit.click();
  await city.selectOption(cityOnly);
  await save.click();
  await confirm.click();
  await expect(editor.getByText(messages.profileLocationSaved)).toBeVisible();
  await page.reload();
  await expect(editor.getByText(cityOnlyLabel, { exact: true })).toBeVisible();
  await expect(editor.getByText(messages.profileLocationSavedCityOnly)).toBeVisible();
  await expect(editor.getByText('تجریش', { exact: true })).toHaveCount(0);

  await setCityState({ reviewed: true, retired: true });
  await page.reload();
  await expect(editor.getByText(cityOnlyLabel, { exact: true })).toBeVisible();
  await expect(editor.getByText(messages.profileLocationRepairCity)).toBeVisible();
  await edit.click();
  await expect(city).toHaveValue('');
  await expect(neighborhood).toBeDisabled();
  await expect(save).toBeDisabled();
  await city.selectOption(shiraz);
  await expect(neighborhood.locator('option[value^="ir-shiraz-"]')).toHaveCount(279);
  await neighborhood.selectOption(maaliAbad);
  await save.click();
  await expect(editor.getByText('معالی آباد', { exact: true })).toBeVisible();
  await expect(editor.getByText(cityOnlyLabel, { exact: true })).toHaveCount(0);

  await setCityState({ reviewed: true, retired: false });

  // A concurrent save refreshes the account summary without replacing an open draft.
  await edit.click();
  await city.selectOption(tehran);
  await neighborhood.selectOption(tajrish);
  const latest = await (await page.request.get('/api/v1/profile', { headers: apiHeaders })).json();
  const otherSave = await page.request.patch('/api/v1/profile/location', {
    headers: apiHeaders,
    data: {
      version: latest.version,
      cityId: cityOnly,
      neighborhoodId: null,
      confirmNeighborhoodRemoval: true,
    },
  });
  expect(otherSave.status()).toBe(200);
  await save.click();
  await confirm.click();
  await expect(editor.getByText(messages.profileLocationConflict)).toBeVisible();
  await expect(neighborhood).toHaveValue(tajrish);
  await editor.getByRole('button', { name: messages.profileLocationCancel }).click();
  await expect(edit).toBeFocused();
  await expect(editor.getByText(cityOnlyLabel, { exact: true })).toBeVisible();
});
