import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createDatabase } from '../../../packages/database/dist/index.js';
import { messages } from '../src/locales/fa-IR';

const api = '/api/v1/profile/photo';

test.use({
  launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] },
});

test('players preview both crops, retry failed replacements, and remove their profile photo', async ({
  page,
  baseURL,
}) => {
  const databaseUrl = process.env.TEST_DATABASE_URL;
  const schemaFile = process.env.TENDER_E2E_SCHEMA_FILE;
  test.skip(
    !databaseUrl || !process.env.TEST_S3_ENDPOINT,
    'Requires isolated PostgreSQL and SeaweedFS',
  );
  if (!databaseUrl || !schemaFile || !baseURL) throw new Error('Isolated database required');
  const { schema } = JSON.parse(await readFile(schemaFile, 'utf8'));
  if (!/^signin_e2e_[a-f0-9]{32}$/.test(schema)) throw new Error('Unsafe schema');
  const url = new URL(databaseUrl);
  url.searchParams.set('options', `-csearch_path=${schema}`);
  const db = createDatabase(url.toString());
  const email = `photo-browser-${randomUUID()}@example.test`;
  const post = (path: string, data: unknown) =>
    page.request.post(`/api/v1/auth/${path}`, { headers: { Origin: baseURL }, data });
  try {
    await db.pool.query('TRUNCATE auth_signin_attempt,auth_signin_cooldown,auth_email_request');
    expect((await post('sign-up', { email, password: 'Abcdef1!' })).status()).toBe(202);
    const job = (
      await db.pool.query('SELECT url FROM auth_mail_outbox WHERE recipient=$1', [email])
    ).rows[0];
    expect((await post('verify-email', { token: new URL(job.url).hash.slice(1) })).status()).toBe(
      202,
    );
  } finally {
    await db.close();
  }
  await page.goto('/signin');
  await page.getByLabel(messages.email, { exact: true }).fill(email);
  await page.getByLabel(messages.password, { exact: true }).fill('Abcdef1!');
  await page.getByRole('button', { name: messages.signin, exact: true }).click();
  await expect(page).toHaveURL('/account');
  const editor = page.getByRole('region', { name: messages.profilePhotoTitle });
  let nameSaveStarted = false;
  const prematurePhotoRequests: string[] = [];
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (path === '/api/v1/profile' && request.method() === 'PATCH') nameSaveStarted = true;
    if (path === api && !nameSaveStarted) prematurePhotoRequests.push(request.method());
  });
  await expect(editor.getByText(messages.profilePhotoNameFirst)).toBeVisible();
  await page.getByRole('textbox', { name: messages.displayName, exact: true }).fill('Sara');
  await page.getByRole('button', { name: messages.profileSave, exact: true }).click();
  await expect(editor.getByLabel(messages.profilePhotoChoose)).toBeEnabled();
  expect(prematurePhotoRequests).toEqual([]);
  const file = editor.getByLabel(messages.profilePhotoChoose);
  if (test.info().project.name === 'desktop') {
    const openCamera = editor.getByRole('button', { name: messages.profilePhotoOpenCamera });
    await expect(openCamera).toBeVisible();
    await openCamera.click();
    const camera = editor.getByLabel(messages.profilePhotoCameraPreview);
    await expect(camera).toBeVisible();
    const shutter = editor.getByRole('button', { name: messages.profilePhotoCamera, exact: true });
    await expect(shutter).toBeEnabled();
    await camera.evaluate((video: HTMLVideoElement) => {
      Object.assign(window, { testCamera: video.srcObject });
    });
    await shutter.click();
    await expect(
      editor.getByRole('img', { name: messages.profilePhotoAvatarPreview }),
    ).toBeVisible();
    await expect(
      editor.getByRole('img', { name: messages.profilePhotoDiscoveryPreview }),
    ).toBeVisible();
    await expect(camera).toHaveCount(0);
    expect(
      await page.evaluate(() =>
        (Reflect.get(window, 'testCamera') as MediaStream)
          .getTracks()
          .map((track) => track.readyState),
      ),
    ).toEqual(['ended']);
    await editor.getByRole('button', { name: messages.cancel, exact: true }).click();
    await openCamera.click();
    await expect(shutter).toBeEnabled();
    await camera.evaluate((element) => {
      Reflect.set(window, 'testCamera', (element as HTMLVideoElement).srcObject);
    });
    await editor.getByRole('button', { name: messages.profilePhotoCloseCamera }).click();
    await expect(openCamera).toBeFocused();
    expect(
      await page.evaluate(() =>
        (Reflect.get(window, 'testCamera') as MediaStream)
          .getTracks()
          .map((track) => track.readyState),
      ),
    ).toEqual(['ended']);
    await page.evaluate(() => {
      navigator.mediaDevices.getUserMedia = async () => {
        throw new DOMException('Denied in test', 'NotAllowedError');
      };
    });
    await openCamera.click();
    await expect(editor.getByRole('alert')).toContainText(messages.profilePhotoCameraUnavailable);
    await expect(file).toBeEnabled();
  }
  const pick = async (color: string, restoreFocus = false) => {
    const base64 = await page.evaluate((fill) => {
      const canvas = document.createElement('canvas');
      canvas.width = 480;
      canvas.height = 640;
      const context = canvas.getContext('2d')!;
      context.fillStyle = fill;
      context.fillRect(0, 0, canvas.width, canvas.height);
      return canvas.toDataURL('image/png').split(',')[1]!;
    }, color);
    const selected = {
      name: 'photo.png',
      mimeType: 'image/png',
      buffer: Buffer.from(base64, 'base64'),
    };
    if (!restoreFocus) return file.setInputFiles(selected);

    const opened = page.waitForEvent('filechooser');
    await file.click();
    const chooser = await opened;
    const rechecking = Promise.withResolvers<void>();
    const resumed = Promise.withResolvers<void>();
    await page.route(
      '**/api/v1/auth/current-session',
      async (route) => {
        rechecking.resolve();
        await resumed.promise;
        await route.continue();
      },
      { times: 1 },
    );
    try {
      await page.evaluate(() => window.dispatchEvent(new Event('focus')));
      await rechecking.promise;
      await expect(editor).toBeHidden();
      expect(await chooser.element().evaluate((element) => element.isConnected)).toBe(true);
      await chooser.setFiles(selected);
    } finally {
      resumed.resolve();
    }
  };
  const save = editor.getByRole('button', { name: messages.profilePhotoSave, exact: true });
  const persisted = page.getByRole('img', { name: messages.profilePhotoAvatar });
  await expect(editor.getByText(messages.profilePhotoHelp)).toBeVisible();
  await file.setInputFiles({
    name: 'unsupported.gif',
    mimeType: 'image/gif',
    buffer: Buffer.from('GIF'),
  });
  await expect(
    editor.getByText(messages.profilePhotoErrors['unsupported-format'], { exact: true }),
  ).toBeVisible();
  await file.setInputFiles({ name: 'bad.png', mimeType: 'image/png', buffer: Buffer.from('fake') });
  await expect(editor.getByText(messages.profilePhotoErrors['invalid-image'])).toBeVisible();
  await pick('red', true);
  await expect(editor.getByRole('img', { name: messages.profilePhotoAvatarPreview })).toBeVisible();
  await expect(
    editor.getByRole('img', { name: messages.profilePhotoDiscoveryPreview }),
  ).toBeVisible();
  await editor.getByRole('slider', { name: messages.profilePhotoVertical }).press('End');
  await expect(persisted).toHaveCount(0);
  await save.click();
  await expect(persisted).toBeVisible();
  const location = page.getByRole('region', { name: messages.profileLocationTitle });
  await location.getByRole('button', { name: messages.profileLocationEdit }).click();
  await location
    .getByLabel(messages.profileLocationCity, { exact: true })
    .selectOption('ir-tehran');
  await location
    .getByLabel(messages.profileLocationNeighborhood, { exact: true })
    .selectOption('ir-tehran-r8321845');
  await location.getByRole('button', { name: messages.profileLocationSave }).click();
  await expect(location.getByText(messages.profileLocationSaved)).toBeVisible();
  await page.getByRole('textbox', { name: messages.displayName, exact: true }).fill('Sara Court');
  await page.getByRole('button', { name: messages.profileSave, exact: true }).click();
  await expect(page.getByText(messages.profileSaved, { exact: true })).toBeVisible();
  await page.reload();
  await expect(persisted).toBeVisible();

  await pick('green');
  const { session } = await (await page.request.get('/api/v1/auth/current-session')).json();
  const profileHeaders = { Origin: baseURL, 'X-Tender-Session-Id': session.id };
  const { version } = await (
    await page.request.get('/api/v1/profile', { headers: profileHeaders })
  ).json();
  const updatedName = await page.request.patch('/api/v1/profile', {
    headers: profileHeaders,
    data: { displayName: 'Sára', version },
  });
  expect(updatedName.status()).toBe(200);
  await save.click();
  const resubmit = editor.getByRole('button', { name: messages.profilePhotoConfirmSave });
  await expect(resubmit).toBeVisible();
  await expect(
    editor.getByRole('img', { name: messages.profilePhotoDiscoveryPreview }),
  ).toBeVisible();
  await page.route(`**${api}`, (route) => route.abort(), { times: 1 });
  await resubmit.click();
  await expect(editor.getByText(messages.profilePhotoUnconfirmed)).toBeVisible();
  await expect(persisted).toBeVisible();
  await expect(
    editor.getByRole('img', { name: messages.profilePhotoDiscoveryPreview }),
  ).toBeVisible();

  await page.route(
    `**${api}`,
    async (route) => {
      expect((await route.fetch()).status()).toBe(200);
      await route.abort();
    },
    { times: 1 },
  );
  await save.click();
  await expect(editor.getByText(messages.profilePhotoSaved)).toBeVisible();
  await expect(persisted).toBeVisible();
  await editor.getByRole('button', { name: messages.profilePhotoRemove, exact: true }).click();
  await expect(persisted).toBeVisible();
  const confirmRemoval = editor.getByRole('button', { name: messages.profilePhotoConfirmRemove });
  await page.mouse.move(0, 0);
  await expect(confirmRemoval).toHaveCSS('color', 'rgb(255, 255, 255)');
  await expect(confirmRemoval).toHaveCSS('background-color', 'rgb(22, 61, 48)');
  await confirmRemoval.click();
  await expect(page.getByRole('img', { name: messages.profileAvatarPlaceholder })).toBeVisible();
  await page.reload();
  await expect(persisted).toHaveCount(0);
  await expect(page.getByRole('img', { name: messages.profileAvatarPlaceholder })).toBeVisible();
});
