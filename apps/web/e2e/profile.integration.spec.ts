import { test, expect, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createDatabase } from '../../../packages/database/dist/index.js';

import { formatAvailabilityWindow, messages } from '../src/locales/fa-IR';
const profilePath = '/api/v1/profile';

test.beforeEach(() => {
  test.skip(!process.env.TEST_DATABASE_URL, 'Requires isolated real API fixture');
});

async function signInNewPlayer(page: Page, origin: string | undefined) {
  const databaseUrl = process.env.TEST_DATABASE_URL;
  const schemaFile = process.env.TENDER_E2E_SCHEMA_FILE;
  if (!databaseUrl || !schemaFile || !origin) throw new Error('Isolated database required');
  const { schema } = JSON.parse(await readFile(schemaFile, 'utf8'));
  if (!/^signin_e2e_[a-f0-9]{32}$/.test(schema)) throw new Error('Unsafe schema');
  const url = new URL(databaseUrl);
  url.searchParams.set('options', `-csearch_path=${schema}`);
  const db = createDatabase(url.toString());
  const email = `profile-browser-${randomUUID()}@example.test`;
  try {
    await db.pool.query('TRUNCATE auth_signin_attempt,auth_signin_cooldown,auth_email_request');
    const signup = await page.request.post('/api/v1/auth/sign-up', {
      headers: { Origin: origin },
      data: { email, password: 'Abcdef1!' },
    });
    expect(signup.status()).toBe(202);
    const job = (
      await db.pool.query('SELECT url FROM auth_mail_outbox WHERE recipient=$1', [email])
    ).rows[0];
    const verify = await page.request.post('/api/v1/auth/verify-email', {
      headers: { Origin: origin },
      data: { token: new URL(job.url).hash.slice(1) },
    });
    expect(verify.status()).toBe(202);
  } finally {
    await db.close();
  }

  await page.goto('/signin');
  await page.getByLabel(messages.email, { exact: true }).fill(email);
  await page.getByLabel(messages.password, { exact: true }).fill('Abcdef1!');
  await page.getByRole('button', { name: messages.signin, exact: true }).click();
  await expect(page).toHaveURL('/account');
}

test('players can edit and clear About me without losing their draft on failure or conflict', async ({
  page,
  baseURL,
}) => {
  await signInNewPlayer(page, baseURL);
  const editor = page.getByRole('region', { name: messages.profileAboutMe });
  const edit = editor.getByRole('button', { name: messages.profileAboutMeEdit });
  const save = editor.getByRole('button', { name: messages.profileAboutMeSave });
  const input = editor.getByRole('textbox', { name: messages.profileAboutMe });
  const path = profilePath + '/about-me';
  const routePattern = '**' + path;
  const bio = 'می‌روم 🎾\n\nPractice <strong>singles</strong> https://example.test';
  await expect(editor.getByText(messages.profileAboutMeEmpty)).toBeVisible();
  await edit.click();
  await expect(input).toBeFocused();
  await expect(editor.getByText(messages.profileAboutMePrivacy)).toBeVisible();
  await input.fill('  \n  ');
  await page.route(routePattern, (route) => route.fulfill({ status: 503 }), { times: 1 });
  await save.click();
  await expect(editor.getByText(messages.profileAboutMeUnconfirmed)).toBeVisible();
  await expect(input).toHaveValue('  \n  ');
  await input.fill('🎾'.repeat(301));
  await expect(input).toHaveValue('🎾'.repeat(301));
  await expect(editor.getByText(messages.profileAboutMeCount(301, 300))).toBeVisible();
  await expect(editor.getByText(messages.profileAboutMeOverLimit(1))).toBeVisible();
  await expect(save).toBeDisabled();
  await editor.getByRole('button', { name: messages.cancel, exact: true }).click();
  await expect(edit).toBeFocused();
  await expect(editor.getByText(messages.profileAboutMeEmpty)).toBeVisible();

  await edit.click();
  await input.fill('  ' + bio + '\n');
  await save.click();
  await expect(editor.getByText(messages.profileAboutMeSaved)).toBeVisible();
  await page.reload();
  const summary = editor.getByText(bio, { exact: true });
  await expect(summary).toBeVisible();
  expect(await summary.innerText()).toBe(bio);
  await expect(summary.locator('strong')).toHaveCount(0);
  await expect(editor.getByRole('link')).toHaveCount(0);

  await edit.click();
  await expect(input).toHaveValue(bio);
  const draft = 'تمرین انفرادی';
  await input.fill(draft);
  await page.route(routePattern, (route) => route.fulfill({ status: 503 }));
  await save.click();
  await expect(editor.getByText(messages.profileAboutMeUnconfirmed)).toBeVisible();
  await expect(input).toHaveValue(draft);
  await page.unroute(routePattern);

  const { session } = await (await page.request.get('/api/v1/auth/current-session')).json();
  const { version } = await (
    await page.request.get(profilePath, { headers: { 'X-Tender-Session-Id': session.id } })
  ).json();
  const latestBio = 'Doubles 🎾';
  const concurrent = await page.request.patch(path, {
    headers: { Origin: baseURL ?? '', 'X-Tender-Session-Id': session.id },
    data: { version, aboutMe: latestBio },
  });
  expect(concurrent.ok()).toBe(true);
  await save.click();
  await expect(editor.getByText(messages.profileAboutMeConflict)).toBeVisible();
  await expect(editor.getByText(latestBio, { exact: true })).toBeVisible();
  await expect(input).toHaveValue(draft);
  const goals = page.getByRole('region', { name: messages.profilePlayingGoals });
  await goals.getByRole('button', { name: messages.profilePlayingGoalsEdit }).click();
  await goals.getByRole('checkbox', { name: messages.profilePlayingGoalsOptions.singles }).check();
  await goals.getByRole('button', { name: messages.profilePlayingGoalsSave }).click();
  await expect(goals.getByText(messages.profilePlayingGoalsSaved)).toBeVisible();
  await editor.getByRole('button', { name: messages.profileAboutMeSaveDraft }).click();
  await expect(editor.getByText(draft, { exact: true })).toBeVisible();

  await page.reload();
  const identity = page.getByRole('region', { name: messages.playerIdentity });
  const nameInput = identity.getByRole('textbox', { name: messages.displayName, exact: true });
  await nameInput.fill('Name draft');
  await edit.click();
  await input.fill('  \n  ');
  const remoteName = 'New saved name';
  await page.route(
    routePattern,
    async (route) => {
      const clear = await route.fetch();
      expect(clear.ok()).toBe(true);
      const { version } = await clear.json();
      const remote = await page.request.patch(profilePath, {
        headers: { Origin: baseURL ?? '', 'X-Tender-Session-Id': session.id },
        data: { version, displayName: remoteName },
      });
      expect(remote.ok()).toBe(true);
      await route.abort();
    },
    { times: 1 },
  );
  await save.click();
  await expect(editor.getByText(messages.profileAboutMeSaved)).toBeVisible();
  await expect(editor.getByText(messages.profileAboutMeEmpty)).toBeVisible();
  await identity.getByRole('button', { name: messages.profileSave }).click();
  await expect(identity.getByText(messages.profileConflict)).toBeVisible();
  await expect(identity.getByText(remoteName, { exact: true })).toBeVisible();
  await expect(nameInput).toHaveValue('Name draft');
  await page.reload();
  await expect(editor.getByText(messages.profileAboutMeEmpty)).toBeVisible();
  await expect(nameInput).toHaveValue(remoteName);
});

test('verified players can save a name, resolve stale edits, and recover interrupted saves', async ({
  page,
  baseURL,
}) => {
  await signInNewPlayer(page, baseURL);
  const editor = page.getByRole('region', { name: messages.playerIdentity });
  const input = editor.getByRole('textbox', { name: messages.displayName, exact: true });
  const save = editor.getByRole('button', { name: messages.profileSave });
  const saved = editor.getByText(messages.profileSaved, { exact: true });
  await expect(editor.getByRole('img', { name: messages.profileAvatarPlaceholder })).toBeVisible();
  await input.fill('۱۲۳');
  await save.click();
  await expect(input).toHaveAttribute('aria-invalid', 'true');
  await expect(input).toHaveValue('۱۲۳');
  await input.fill('  علی‌رضا  ');
  await save.click();
  await expect(saved).toBeVisible();
  await page.reload();
  await expect(input).toHaveValue('علی‌رضا');

  const { session } = await (await page.request.get('/api/v1/auth/current-session')).json();
  const otherSave = async (version: number, displayName: string) => {
    const response = await page.request.patch(profilePath, {
      headers: { Origin: baseURL ?? '', 'X-Tender-Session-Id': session.id },
      data: { version, displayName },
    });
    expect(response.status()).toBe(200);
  };
  await input.fill('Sara');
  await otherSave(1, 'سارا');
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(input).toHaveValue('Sara');
  await page.evaluate(() => window.dispatchEvent(new Event('tender:session-invalidated')));
  await expect(input).toHaveValue('Sara');
  await save.click();
  await expect(editor.getByText('سارا', { exact: true })).toBeVisible();
  await expect(input).toHaveValue('Sara');

  await otherSave(2, 'سارا احمدی');
  const replace = editor.getByRole('button', { name: messages.profileSaveDraft });
  await replace.click();
  await expect(editor.getByText('سارا احمدی', { exact: true })).toBeVisible();
  await editor.getByRole('button', { name: messages.profileUseSaved }).click();
  await expect(input).toHaveValue('سارا احمدی');
  await expect(input).toBeFocused();

  await input.fill('Sara');
  await page.route(
    '**/api/v1/profile',
    async (route) => {
      expect((await route.fetch()).status()).toBe(200);
      await route.abort();
    },
    { times: 1 },
  );
  await save.click();
  await expect(saved).toBeVisible();

  await input.fill('Sara-2');
  await page.route('**/api/v1/profile', (route) => route.abort());
  await save.click();
  await expect(editor.getByText(messages.profileSaveUnconfirmed)).toBeVisible();
  await expect(input).toHaveValue('Sara-2');
  await page.unrouteAll();
  await save.click();
  await expect(saved).toBeVisible();
  await page.reload();
  await expect(input).toHaveValue('Sara-2');

  await page.route('**/api/v1/profile', (route) => route.abort(), { times: 1 });
  await save.click();
  await expect(editor.getByText(messages.profileSaveUnconfirmed)).toBeVisible();
  await expect(saved).toHaveCount(0);

  const context = await page.request.post('/api/v1/auth/sign-out-context', {
    headers: { Origin: baseURL ?? '' },
    data: {},
  });
  expect(context.status()).toBe(200);
  const { installationId, userId, sessionId } = await context.json();
  let writesWhileLocked = 0;
  await page.route('**/api/v1/profile', (route) => {
    if (route.request().method() === 'PATCH') writesWhileLocked++;
    return route.continue();
  });
  await page.route('**/api/v1/auth/sign-out', (route) => route.abort());
  await input.fill('Unsaved');
  // Model an intent already persisted by another tab before its notification arrives.
  await page.evaluate(
    (intent) => {
      localStorage.setItem(`tender.signout.pending.${intent.operationId}`, JSON.stringify(intent));
    },
    { installationId, userId, sessionId, operationId: randomUUID(), version: 1 },
  );
  await save.click();
  await expect(editor).toHaveCount(0);
  expect(writesWhileLocked).toBe(0);
});

test('playing level keeps the draft on save failure and conflict and discards it on cancel or reload', async ({
  page,
  baseURL,
}) => {
  await signInNewPlayer(page, baseURL);
  const editor = page.getByRole('region', { name: messages.profilePlayingLevel });
  const edit = editor.getByRole('button', { name: messages.profilePlayingLevelEdit });
  const save = editor.getByRole('button', { name: messages.profilePlayingLevelSave });
  const level = editor.getByLabel(messages.profilePlayingLevel, { exact: true });
  const saved = editor.getByRole('status').filter({ hasText: messages.profilePlayingLevelSaved });
  const path = '/api/v1/profile/playing-level';

  await edit.click();
  await expect(level).toBeFocused();
  await expect(level).toHaveCSS('height', '48px');
  await expect(level).toHaveCSS('border-top-right-radius', '8px');
  await expect(level).toHaveValue('');
  await expect(save).toBeDisabled();
  await level.press('Tab');
  await page.keyboard.press('Shift+Tab');
  await expect(level).toBeFocused();
  await expect(level).toHaveCSS('outline-color', 'rgb(35, 91, 67)');
  await expect(level).toHaveCSS('outline-width', '2px');
  await expect(level.getByRole('option')).toHaveText([
    messages.profilePlayingLevelChoose,
    ...Object.values(messages.profilePlayingLevelOptions),
  ]);
  await level.selectOption('advanced');
  const { session } = await (await page.request.get('/api/v1/auth/current-session')).json();
  const headers = { Origin: baseURL ?? '', 'X-Tender-Session-Id': session.id };
  const displayName = 'Sara';
  const concurrentName = await page.request.patch(profilePath, {
    headers,
    data: { version: 0, displayName },
  });
  expect(concurrentName.status()).toBe(200);
  await save.click();
  const conflict = editor.getByRole('alert');
  await expect(conflict).toContainText(messages.profilePlayingLevelConflict);
  await expect(conflict).toContainText(messages.profilePlayingLevelUnset);
  await expect(conflict.getByText(displayName, { exact: true })).toBeVisible();
  await expect(level).toHaveValue('advanced');
  await expect(save).toBeFocused();
  await save.click();
  await expect(saved).toBeVisible();
  await expect(edit).toBeFocused();
  await page.reload();
  await expect(
    editor.getByText(messages.profilePlayingLevelOptions.advanced, { exact: true }),
  ).toBeVisible();

  await edit.click();
  await level.selectOption('beginner');
  await editor.getByRole('button', { name: messages.cancel }).click();
  await edit.click();
  await expect(level).toHaveValue('advanced');
  await level.selectOption('beginner');
  await page.reload();
  await edit.click();
  await expect(level).toHaveValue('advanced');

  await level.selectOption('beginner');
  await page.route(`**${path}`, (route) => route.abort(), { times: 1 });
  await save.click();
  await expect(editor.getByRole('alert')).toHaveText(messages.profilePlayingLevelSaveFailed);
  await expect(level).toHaveValue('beginner');
  await expect(save).toBeFocused();

  const concurrent = await page.request.patch(path, {
    headers,
    data: { version: 2, playingLevel: 'intermediate' },
  });
  expect(concurrent.status()).toBe(200);
  await save.click();
  await expect(editor.getByRole('alert')).toContainText(messages.profilePlayingLevelConflict);
  await expect(
    editor.locator('p').filter({ hasText: messages.profilePlayingLevelOptions.intermediate }),
  ).toBeVisible();
  await expect(level).toHaveValue('beginner');
  await save.click();
  await expect(saved).toBeVisible();
  await page.reload();
  await expect(
    editor.getByText(messages.profilePlayingLevelOptions.beginner, { exact: true }),
  ).toBeVisible();
});

test('playing level recovers a committed save and restores focus after Account refresh', async ({
  page,
  baseURL,
  isMobile,
}) => {
  test.skip(isMobile, 'The same request recovery and focus behavior is covered on desktop');
  await signInNewPlayer(page, baseURL);
  const editor = page.getByRole('region', { name: messages.profilePlayingLevel });
  const edit = editor.getByRole('button', { name: messages.profilePlayingLevelEdit });
  const save = editor.getByRole('button', { name: messages.profilePlayingLevelSave });
  const saved = page.getByText(messages.profilePlayingLevelSaved, { exact: true });
  const recoveryStarted = Promise.withResolvers<void>();
  const finishRecovery = Promise.withResolvers<void>();
  const finishRefresh = Promise.withResolvers<void>();

  await edit.click();
  await editor.getByRole('combobox').selectOption('advanced');
  await page.route(
    '**/api/v1/profile/playing-level',
    async (route) => {
      expect((await route.fetch()).status()).toBe(200);
      await route.abort();
    },
    { times: 1 },
  );
  await page.route(
    `**${profilePath}`,
    async (route) => {
      expect(route.request().method()).toBe('GET');
      recoveryStarted.resolve();
      await finishRecovery.promise;
      await route.continue();
    },
    { times: 1 },
  );
  await page.route(
    '**/api/v1/auth/session-activity',
    async (route) => {
      await finishRefresh.promise;
      await route.continue();
    },
    { times: 1 },
  );
  await save.click();
  try {
    try {
      await recoveryStarted.promise;
      await expect(save).toBeDisabled();
      await page.getByRole('button', { name: messages.refreshAccount }).click();
      await expect(editor).toBeHidden();
    } finally {
      finishRecovery.resolve();
    }
    await expect(saved).toHaveCount(1);
    await expect(saved).toBeHidden();
  } finally {
    finishRefresh.resolve();
  }
  await expect(saved).toBeVisible();
  await expect(
    editor.getByText(messages.profilePlayingLevelOptions.advanced, { exact: true }),
  ).toBeVisible();
  await expect(edit).toBeFocused();
  await page.reload();
  await expect(
    editor.getByText(messages.profilePlayingLevelOptions.advanced, { exact: true }),
  ).toBeVisible();
});

test('level recovery keeps a conflict draft and a definite rejection stays unconfirmed', async ({
  page,
  baseURL,
  isMobile,
}) => {
  test.skip(isMobile, 'The same request recovery and focus behavior is covered on desktop');
  await signInNewPlayer(page, baseURL);
  const editor = page.getByRole('region', { name: messages.profilePlayingLevel });
  const edit = editor.getByRole('button', { name: messages.profilePlayingLevelEdit });
  const save = editor.getByRole('button', { name: messages.profilePlayingLevelSave });
  const level = editor.getByRole('combobox');
  const alert = editor.getByRole('alert');
  const path = `${profilePath}/playing-level`;
  const { session } = await (await page.request.get('/api/v1/auth/current-session')).json();

  await edit.click();
  await level.selectOption('advanced');
  await page.route(
    `**${path}`,
    async (route) => {
      const newer = await page.request.patch(path, {
        headers: { Origin: baseURL ?? '', 'X-Tender-Session-Id': session.id },
        data: { version: 0, playingLevel: 'intermediate' },
      });
      expect(newer.status()).toBe(200);
      await route.abort();
    },
    { times: 1 },
  );
  await save.click();
  await expect(alert).toContainText(
    messages.profilePlayingLevelSavedValue(messages.profilePlayingLevelOptions.intermediate),
  );
  await expect(level).toHaveValue('advanced');
  await expect(save).toBeFocused();

  await save.click();
  await expect(editor.getByRole('status')).toHaveText(messages.profilePlayingLevelSaved);
  await expect(edit).toBeFocused();

  await edit.click();
  await expect(level).toHaveValue('advanced');
  await page.route(
    `**${path}`,
    (route) => route.fulfill({ status: 400, contentType: 'text/plain', body: 'Bad request' }),
    { times: 1 },
  );
  await save.click();
  await expect(alert).toHaveText(messages.profilePlayingLevelSaveFailed);
  await expect(level).toHaveValue('advanced');
  await expect(save).toBeFocused();
});

test('playing goals are selectable by keyboard and touch, saved explicitly, and restored on cancel', async ({
  page,
  baseURL,
  isMobile,
}, info) => {
  await signInNewPlayer(page, baseURL);
  const editor = page.getByRole('region', { name: messages.profilePlayingGoals });
  const edit = editor.getByRole('button', { name: messages.profilePlayingGoalsEdit });
  const save = editor.getByRole('button', { name: messages.profilePlayingGoalsSave });
  const friendly = editor.getByRole('checkbox', {
    name: messages.profilePlayingGoalsOptions.friendly_practice,
  });
  const doubles = editor.getByRole('checkbox', {
    name: messages.profilePlayingGoalsOptions.doubles,
  });
  const saved = editor.getByText(messages.profilePlayingGoalsSaved, { exact: true });
  const selectedSummary = editor.getByRole('paragraph').filter({
    hasText: new RegExp(
      `^${messages.profilePlayingGoalsOptions.friendly_practice}.+${messages.profilePlayingGoalsOptions.doubles}$`,
    ),
  });

  await expect(editor.getByText(messages.profilePlayingGoalsUnset, { exact: true })).toBeVisible();
  await edit.click();
  await expect(editor.getByRole('checkbox')).toHaveCount(4);
  await expect(editor.getByRole('checkbox', { checked: true })).toHaveCount(0);
  await save.press('Enter');
  await expect(editor.getByRole('alert')).toHaveText(messages.profilePlayingGoalsRequired);
  await expect(friendly).toBeFocused();
  await expect(friendly).toHaveAttribute('aria-invalid', 'true');
  await expect(friendly).toHaveCSS('outline-color', 'rgb(35, 91, 67)');
  await expect(friendly).toHaveCSS('outline-width', '2px');
  const friendlyRow = editor.locator('[data-slot=field]').filter({
    has: page.getByRole('checkbox', {
      name: messages.profilePlayingGoalsOptions.friendly_practice,
    }),
  });
  await expect(friendlyRow).toHaveCSS('background-color', 'rgb(254, 243, 242)');
  await expect(friendlyRow).toHaveCSS('outline-color', 'rgb(180, 35, 24)');
  await friendly.press('Space');
  await expect(friendly).toBeChecked();
  await expect(friendly).toHaveCSS('accent-color', 'rgb(22, 61, 48)');
  await expect(friendly).not.toHaveAttribute('aria-invalid', 'true');
  if (isMobile) await doubles.tap();
  else await doubles.check();
  await editor.screenshot({ path: info.outputPath('playing-goals-selected.png') });
  await expect(editor.getByText(messages.profilePlayingGoalsUnset, { exact: true })).toBeVisible();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(
    `**${profilePath}/playing-goals`,
    async (route) => {
      await gate;
      await route.continue();
    },
    { times: 1 },
  );
  try {
    await save.click();
    await expect(friendly).toBeDisabled();
    await expect(friendly).toBeChecked();
    await expect(doubles).toBeDisabled();
    await expect(doubles).toBeChecked();
    await editor.screenshot({ path: info.outputPath('playing-goals-disabled.png') });
  } finally {
    release();
  }
  await expect(saved).toBeVisible();
  await expect(edit).toBeFocused();
  await expect(selectedSummary).toBeVisible();

  await page.reload();
  await edit.click();
  await expect(friendly).toBeChecked();
  await expect(doubles).toBeChecked();
  await friendly.uncheck();
  await doubles.uncheck();
  await save.click();
  await expect(editor.getByRole('alert')).toHaveText(messages.profilePlayingGoalsRequired);
  await expect(selectedSummary).toBeVisible();
  await editor.getByRole('button', { name: messages.cancel, exact: true }).click();
  await edit.click();
  await expect(friendly).toBeChecked();
  await expect(doubles).toBeChecked();
});

test('playing goals retain the draft on conflict or interruption and reconcile a committed save', async ({
  page,
  baseURL,
  isMobile,
}) => {
  test.skip(isMobile, 'The same browser request and conflict behavior is covered on desktop');
  await signInNewPlayer(page, baseURL);
  const editor = page.getByRole('region', { name: messages.profilePlayingGoals });
  const edit = editor.getByRole('button', { name: messages.profilePlayingGoalsEdit });
  const save = editor.getByRole('button', { name: messages.profilePlayingGoalsSave });
  const singles = editor.getByRole('checkbox', {
    name: messages.profilePlayingGoalsOptions.singles,
  });
  const doubles = editor.getByRole('checkbox', {
    name: messages.profilePlayingGoalsOptions.doubles,
  });
  const path = profilePath + '/playing-goals';
  const { session } = await (await page.request.get('/api/v1/auth/current-session')).json();

  await edit.click();
  await singles.check();
  expect(
    (
      await page.request.patch(path, {
        headers: { Origin: baseURL ?? '', 'X-Tender-Session-Id': session.id },
        data: { version: 0, playingGoals: ['doubles'] },
      })
    ).status(),
  ).toBe(200);
  await save.click();
  const conflict = editor.getByRole('alert');
  await expect(conflict).toContainText(messages.profilePlayingGoalsConflict);
  await expect(
    editor.getByText(messages.profilePlayingGoalsOptions.doubles, { exact: true }).first(),
  ).toBeVisible();
  await expect(singles).toBeChecked();
  await expect(doubles).not.toBeChecked();
  await editor.getByRole('button', { name: messages.profilePlayingGoalsUseSaved }).click();
  await edit.click();
  await expect(singles).not.toBeChecked();
  await expect(doubles).toBeChecked();

  await doubles.uncheck();
  await singles.check();
  await page.route(`**${path}`, (route) => route.abort(), { times: 1 });
  await save.click();
  await expect(editor.getByRole('alert')).toHaveText(messages.profilePlayingGoalsUnconfirmed);
  await expect(singles).toBeChecked();
  await expect(doubles).not.toBeChecked();

  await page.route(
    `**${path}`,
    async (route) => {
      expect((await route.fetch()).status()).toBe(200);
      await route.abort();
    },
    { times: 1 },
  );
  await save.click();
  await expect(editor.getByText(messages.profilePlayingGoalsSaved, { exact: true })).toBeVisible();
  await expect(
    editor.getByText(messages.profilePlayingGoalsOptions.singles, { exact: true }),
  ).toBeVisible();

  await edit.click();
  await doubles.check();
  const concurrent = await page.request.patch(path, {
    headers: { Origin: baseURL ?? '', 'X-Tender-Session-Id': session.id },
    data: { version: 2, playingGoals: ['friendly_practice'] },
  });
  expect(concurrent.status()).toBe(200);
  await save.click();
  const retry = editor.getByRole('button', { name: messages.profilePlayingGoalsSaveDraft });
  await expect(retry).toBeFocused();
  await expect(singles).toBeChecked();
  await expect(doubles).toBeChecked();

  const level = page.getByRole('region', { name: messages.profilePlayingLevel });
  await level.getByRole('button', { name: messages.profilePlayingLevelEdit }).click();
  await level.getByRole('combobox').selectOption('intermediate');
  await level.getByRole('button', { name: messages.profilePlayingLevelSave }).click();
  await expect(level.getByText(messages.profilePlayingLevelSaved, { exact: true })).toBeVisible();

  await retry.click();
  await expect(editor.getByText(messages.profilePlayingGoalsSaved, { exact: true })).toBeVisible();
});

test.describe('daily availability', () => {
  test.use({ timezoneId: 'Europe/Rome' });

  test('availability uses Tehran hours when selected by keyboard or touch', async ({
    page,
    baseURL,
    isMobile,
  }) => {
    await signInNewPlayer(page, baseURL);
    const editor = page.getByRole('region', { name: messages.profileWeeklyAvailability });
    const edit = editor.getByRole('button', { name: messages.profileWeeklyAvailabilityEdit });
    const save = editor.getByRole('button', { name: messages.profileWeeklyAvailabilitySave });
    const morning = editor.getByRole('checkbox', { name: formatAvailabilityWindow('morning') });
    const evening = editor.getByRole('checkbox', { name: formatAvailabilityWindow('evening') });
    const saved = editor.getByRole('paragraph').filter({
      hasText: new RegExp(
        `^${messages.profileWeeklyAvailabilityOptions.morning.label}.+${messages.profileWeeklyAvailabilityOptions.evening.label}`,
      ),
    });

    await expect(editor.getByText(messages.profileWeeklyAvailabilityContext)).toBeVisible();
    await expect(
      editor.getByText(messages.profileWeeklyAvailabilityUnset, { exact: true }),
    ).toBeVisible();
    await edit.click();
    await expect(editor.getByRole('checkbox')).toHaveCount(3);
    await expect(editor.getByRole('checkbox', { checked: true })).toHaveCount(0);
    await save.click();
    await expect(editor.getByRole('alert')).toHaveText(messages.profileWeeklyAvailabilityRequired);
    await expect(morning).toBeFocused();
    if (isMobile) await evening.tap();
    else await evening.check();
    await morning.press('Space');
    await expect(morning).toBeChecked();
    await expect(morning).toHaveCSS('accent-color', 'rgb(22, 61, 48)');
    await save.click();
    await expect(saved).toContainText(messages.profileWeeklyAvailabilityOptions.morning.hours);
    await expect(saved).toContainText(messages.profileWeeklyAvailabilityOptions.evening.hours);
    await expect(edit).toBeFocused();

    await page.reload();
    await expect(editor.getByText(messages.profileWeeklyAvailabilityContext)).toBeVisible();
    await expect(saved).toBeVisible();
    await edit.click();
    await expect(morning).toBeChecked();
    await expect(evening).toBeChecked();
    await morning.uncheck();
    await editor.getByRole('button', { name: messages.cancel, exact: true }).click();
    await edit.click();
    await expect(morning).toBeChecked();
    await expect(evening).toBeChecked();

    if (!isMobile) {
      // The desktop flow also verifies the shared editor against the availability endpoint.
      await morning.uncheck();
      const { session } = await (await page.request.get('/api/v1/auth/current-session')).json();
      const path = profilePath + '/weekly-availability';
      const other = await page.request.patch(path, {
        headers: { Origin: baseURL ?? '', 'X-Tender-Session-Id': session.id },
        data: { version: 1, windows: ['afternoon'] },
      });
      expect(other.status()).toBe(200);
      await save.click();
      await expect(editor.getByRole('alert')).toHaveText(
        messages.profileWeeklyAvailabilityConflict,
      );
      await expect(
        editor.getByRole('paragraph').filter({
          hasText: messages.profileWeeklyAvailabilityOptions.afternoon.hours,
        }),
      ).toBeVisible();
      await expect(evening).toBeChecked();
      await expect(morning).not.toBeChecked();

      await page.route(
        `**${path}`,
        async (route) => {
          expect((await route.fetch()).status()).toBe(200);
          await route.abort();
        },
        { times: 1 },
      );
      await editor
        .getByRole('button', { name: messages.profileWeeklyAvailabilitySaveDraft })
        .click();
      await expect(editor.getByRole('status')).toHaveText(messages.profileWeeklyAvailabilitySaved);
      await expect(
        editor.getByRole('paragraph').filter({
          hasText: messages.profileWeeklyAvailabilityOptions.evening.hours,
        }),
      ).toBeVisible();
      await expect(editor.getByText(messages.profileWeeklyAvailabilityContext)).toBeVisible();
    }
  });
});
