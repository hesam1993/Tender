import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createDatabase } from '../../../packages/database/dist/index.js';
import { messages } from '../src/locales/fa-IR';

test('preferred courts retain draft edits, reconcile saves, and confirm city removals', async ({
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
  const database = createDatabase(url.toString());
  const email = `venues-browser-${randomUUID()}@example.test`;
  const post = (path: string, data: unknown) =>
    page.request.post(`/api/v1/auth/${path}`, { headers: { Origin: baseURL }, data });

  try {
    await database.pool.query(
      'TRUNCATE auth_signin_attempt,auth_signin_cooldown,auth_email_request',
    );
    expect((await post('sign-up', { email, password: 'Abcdef1!' })).status()).toBe(202);
    const { url: link } = (
      await database.pool.query('SELECT url FROM auth_mail_outbox WHERE recipient=$1', [email])
    ).rows[0];
    expect((await post('verify-email', { token: new URL(link).hash.slice(1) })).status()).toBe(202);
    expect((await post('sign-in', { email, password: 'Abcdef1!' })).status()).toBe(200);
    const { session } = await (await page.request.get('/api/v1/auth/current-session')).json();
    const headers = { Origin: baseURL, 'X-Tender-Session-Id': session.id };
    const location = await page.request.patch('/api/v1/profile/location', {
      headers,
      data: { version: 0, cityId: 'ir-tehran', neighborhoodId: 'ir-tehran-r8321845' },
    });
    expect(location.status()).toBe(200);

    await page.goto('/account');
    const venues = page.getByRole('region', { name: messages.profileVenuesTitle });
    const edit = venues.getByRole('button', { name: messages.profileVenuesEdit });
    const save = venues.getByRole('button', { name: messages.profileVenuesSave, exact: true });
    const search = venues.getByLabel(messages.profileVenuesSearch);
    const selected = venues.getByRole('list', { name: messages.profileVenuesSelected });
    await expect(venues.getByText(messages.profileVenuesUnset)).toBeVisible();
    await edit.click();
    await venues.getByRole('checkbox', { name: /باشگاه آزمایشی نارون/ }).check();
    await venues
      .getByLabel(messages.profileLocationNeighborhood)
      .selectOption('ir-tehran-r8321834');
    await venues.getByRole('checkbox', { name: /باشگاه آزمایشی سرو/ }).check();
    await expect(venues.getByRole('checkbox', { name: /باشگاه آزمایشی نارون/ })).toHaveCount(0);
    await expect(selected.getByText('باشگاه آزمایشی نارون', { exact: true })).toBeVisible();

    await page.route('**/api/v1/catalog/cities/ir-tehran/venues?*', (route) => route.abort(), {
      times: 1,
    });
    await search.fill('نام ناموجود');
    await expect(venues.getByText(messages.profileVenuesLookupFailed)).toBeVisible();
    await venues.getByRole('button', { name: messages.profileLocationRetry }).click();
    await expect(venues.getByText(messages.profileVenuesNoMatches)).toBeVisible();
    await expect(selected.getByText('باشگاه آزمایشی سرو', { exact: true })).toBeVisible();

    const external = await page.request.patch('/api/v1/profile/preferred-venues', {
      headers,
      data: { version: 1, venueIds: ['mock-venue-a'] },
    });
    expect(external.status()).toBe(200);
    await save.click();
    await expect(venues.getByText(messages.profileVenuesConflict)).toBeVisible();
    await expect(selected.getByRole('listitem')).toHaveCount(3);

    await page.route(
      '**/api/v1/profile/preferred-venues',
      async (route) => {
        expect((await route.fetch()).status()).toBe(200);
        await route.abort();
      },
      { times: 1 },
    );
    await save.click();
    await expect(venues.getByText(messages.profileVenuesSaved)).toBeVisible();
    await expect(edit).toBeFocused();
    await expect(venues.getByRole('listitem')).toHaveCount(3);

    await database.pool.query(
      "UPDATE catalog_venue SET retired_at = now() WHERE id = 'mock-venue-a'",
    );
    await page.reload();
    await expect(venues.getByText(messages.profileVenuesUnavailable)).toBeVisible();
    const area = page.getByRole('region', { name: messages.profileLocationTitle });
    const changeLocation = async () => {
      await area.getByRole('button', { name: messages.profileLocationEdit }).click();
      await area.getByLabel(messages.profileLocationCity).selectOption('ir-mashhad');
      await area
        .getByLabel(messages.profileLocationNeighborhood)
        .selectOption('ir-mashhad-n3575234091');
      await area.getByRole('button', { name: messages.profileLocationSave }).click();
    };
    await changeLocation();
    const warning = area
      .getByRole('alert')
      .filter({ hasText: messages.profileLocationRemoveVenues });
    await expect(warning.getByRole('listitem')).toHaveCount(3);
    await expect(warning.getByText('باشگاه آزمایشی کوی تنیس')).toBeVisible();
    await area.getByRole('button', { name: messages.profileLocationCancel }).click();
    await expect(venues.getByRole('listitem')).toHaveCount(3);

    await database.pool.query("UPDATE catalog_city SET retired_at = now() WHERE id = 'ir-tehran'");
    await page.reload();
    await edit.click();
    await expect(venues.getByText(messages.profileVenuesRepair)).toBeVisible();
    await expect(venues.getByRole('checkbox')).toHaveCount(0);
    const remove = venues.getByRole('button', {
      name: messages.profileVenuesRemove('باشگاه آزمایشی نارون'),
    });
    await remove.focus();
    await remove.press('Enter');
    await expect(
      venues.getByRole('group', { name: messages.profileVenuesSelected, exact: true }),
    ).toBeFocused();
    await venues.getByRole('button', { name: messages.profileVenuesRepairAction }).click();
    await expect(venues.getByText(messages.profileVenuesRepairDirty)).toBeVisible();
    await venues.getByRole('button', { name: messages.profileVenuesSaveAndRepair }).click();
    await expect(venues.getByRole('listitem')).toHaveCount(2);
    await area.getByLabel(messages.profileLocationCity).selectOption('ir-mashhad');
    await area
      .getByLabel(messages.profileLocationNeighborhood)
      .selectOption('ir-mashhad-n3575234091');
    await area.getByRole('button', { name: messages.profileLocationSave }).click();
    await expect(warning.getByRole('listitem')).toHaveCount(2);
    await area.getByRole('button', { name: messages.profileLocationConfirmation }).click();
    await expect(venues.getByText(messages.profileVenuesUnset)).toBeVisible();
    await edit.click();
    await expect(venues.getByText(messages.profileVenuesEmpty)).toBeVisible();
  } finally {
    try {
      await database.pool.query("UPDATE catalog_city SET retired_at = NULL WHERE id = 'ir-tehran'");
      await database.pool.query(
        "UPDATE catalog_venue SET retired_at = NULL WHERE id = 'mock-venue-a'",
      );
    } finally {
      await database.close();
    }
  }
});
