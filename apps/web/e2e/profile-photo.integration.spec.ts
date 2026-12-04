import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createDatabase } from '../../../packages/database/dist/index.js';

const origin = 'http://127.0.0.1:3000';
const api = '/api/v1/profile/photo';

test.use({
  launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] },
});

test('players preview both crops, retry failed replacements, and remove their profile photo', async ({
  page,
}) => {
  const databaseUrl = process.env.TEST_DATABASE_URL;
  const schemaFile = process.env.TENDER_E2E_SCHEMA_FILE;
  test.skip(
    !databaseUrl || !process.env.TEST_S3_ENDPOINT,
    'Requires isolated PostgreSQL and SeaweedFS',
  );
  if (!databaseUrl || !schemaFile) throw new Error('Isolated database required');
  const { schema } = JSON.parse(await readFile(schemaFile, 'utf8'));
  if (!/^signin_e2e_[a-f0-9]{32}$/.test(schema)) throw new Error('Unsafe schema');
  const url = new URL(databaseUrl);
  url.searchParams.set('options', `-csearch_path=${schema}`);
  const db = createDatabase(url.toString());
  const email = `photo-browser-${randomUUID()}@example.test`;
  const post = (path: string, data: unknown) =>
    page.request.post(`/api/v1/auth/${path}`, { headers: { Origin: origin }, data });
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
  await page.getByLabel('ایمیل', { exact: true }).fill(email);
  await page.getByLabel('رمز عبور', { exact: true }).fill('Abcdef1!');
  await page.getByRole('button', { name: 'ورود', exact: true }).click();
  await expect(page).toHaveURL('/account');
  const editor = page.getByRole('region', { name: 'عکس پروفایل' });
  let nameSaveStarted = false;
  const prematurePhotoRequests: string[] = [];
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (path === '/api/v1/profile' && request.method() === 'PATCH') nameSaveStarted = true;
    if (path === api && !nameSaveStarted) prematurePhotoRequests.push(request.method());
  });
  await expect(editor.getByText('ابتدا نام نمایشی خود را ذخیره کنید.')).toBeVisible();
  await page.getByRole('textbox', { name: 'نام نمایشی', exact: true }).fill('Sara');
  await page.getByRole('button', { name: 'ذخیرهٔ نام', exact: true }).click();
  await expect(editor.getByLabel('انتخاب عکس')).toBeEnabled();
  expect(prematurePhotoRequests).toEqual([]);
  const file = editor.getByLabel('انتخاب عکس');
  if (test.info().project.name === 'desktop') {
    const openCamera = editor.getByRole('button', { name: 'باز کردن دوربین' });
    await expect(openCamera).toBeVisible();
    await openCamera.click();
    const camera = editor.getByLabel('پیش‌نمایش دوربین');
    await expect(camera).toBeVisible();
    const shutter = editor.getByRole('button', { name: 'گرفتن عکس', exact: true });
    await expect(shutter).toBeEnabled();
    await camera.evaluate((video: HTMLVideoElement) => {
      Object.assign(window, { testCamera: video.srcObject });
    });
    await shutter.click();
    await expect(editor.getByRole('img', { name: 'پیش‌نمایش نمایه' })).toBeVisible();
    await expect(editor.getByRole('img', { name: 'پیش‌نمایش کارت کشف' })).toBeVisible();
    await expect(camera).toHaveCount(0);
    expect(
      await page.evaluate(() =>
        (Reflect.get(window, 'testCamera') as MediaStream)
          .getTracks()
          .map((track) => track.readyState),
      ),
    ).toEqual(['ended']);
    await editor.getByRole('button', { name: 'انصراف', exact: true }).click();
    await openCamera.click();
    await expect(shutter).toBeEnabled();
    await camera.evaluate((element) => {
      Reflect.set(window, 'testCamera', (element as HTMLVideoElement).srcObject);
    });
    await editor.getByRole('button', { name: 'بستن دوربین' }).click();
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
    await expect(editor.getByRole('alert')).toContainText('دوربین در دسترس نیست');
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
  const save = editor.getByRole('button', { name: 'ذخیرهٔ عکس', exact: true });
  const persisted = page.getByRole('img', { name: 'عکس ذخیره‌شدهٔ پروفایل' });
  await expect(editor.getByText('JPEG، PNG یا WebP ثابت، تا ۴ مگابایت.')).toBeVisible();
  await file.setInputFiles({
    name: 'unsupported.gif',
    mimeType: 'image/gif',
    buffer: Buffer.from('GIF'),
  });
  await expect(
    editor.getByText('یک تصویر ثابت JPEG، PNG یا WebP انتخاب کنید.', { exact: true }),
  ).toBeVisible();
  await file.setInputFiles({ name: 'bad.png', mimeType: 'image/png', buffer: Buffer.from('fake') });
  await expect(editor.getByText('این فایل تصویر معتبر نیست.')).toBeVisible();
  await pick('red', true);
  await expect(editor.getByRole('img', { name: 'پیش‌نمایش نمایه' })).toBeVisible();
  await expect(editor.getByRole('img', { name: 'پیش‌نمایش کارت کشف' })).toBeVisible();
  await editor.getByRole('slider', { name: 'موقعیت عمودی' }).press('End');
  await expect(persisted).toHaveCount(0);
  await save.click();
  await expect(persisted).toBeVisible();
  const location = page.getByRole('region', { name: 'محدودهٔ بازی' });
  await location.getByRole('button', { name: 'ویرایش محدودهٔ بازی' }).click();
  await location.getByLabel('شهر', { exact: true }).selectOption('city-b');
  await location.getByRole('button', { name: 'ذخیرهٔ محدودهٔ بازی' }).click();
  await expect(location.getByText('محدودهٔ بازی ذخیره شد.')).toBeVisible();
  await page.getByRole('textbox', { name: 'نام نمایشی', exact: true }).fill('Sara Court');
  await page.getByRole('button', { name: 'ذخیرهٔ نام', exact: true }).click();
  await expect(page.getByText('نام نمایشی ذخیره شد.', { exact: true })).toBeVisible();
  await page.reload();
  await expect(persisted).toBeVisible();

  await pick('green');
  const { session } = await (await page.request.get('/api/v1/auth/current-session')).json();
  const profileHeaders = { Origin: origin, 'X-Tender-Session-Id': session.id };
  const { version } = await (
    await page.request.get('/api/v1/profile', { headers: profileHeaders })
  ).json();
  const updatedName = await page.request.patch('/api/v1/profile', {
    headers: profileHeaders,
    data: { displayName: 'Sára', version },
  });
  expect(updatedName.status()).toBe(200);
  await save.click();
  const resubmit = editor.getByRole('button', { name: 'تأیید دوبارهٔ ذخیرهٔ عکس' });
  await expect(resubmit).toBeVisible();
  await expect(editor.getByRole('img', { name: 'پیش‌نمایش کارت کشف' })).toBeVisible();
  await page.route(`**${api}`, (route) => route.abort(), { times: 1 });
  await resubmit.click();
  await expect(editor.getByText('ذخیرهٔ تغییر تأیید نشد. دوباره تلاش کنید.')).toBeVisible();
  await expect(persisted).toBeVisible();
  await expect(editor.getByRole('img', { name: 'پیش‌نمایش کارت کشف' })).toBeVisible();

  await page.route(
    `**${api}`,
    async (route) => {
      expect((await route.fetch()).status()).toBe(200);
      await route.abort();
    },
    { times: 1 },
  );
  await save.click();
  await expect(editor.getByText('عکس پروفایل ذخیره شد.')).toBeVisible();
  await expect(persisted).toBeVisible();
  await editor.getByRole('button', { name: 'حذف عکس', exact: true }).click();
  await expect(persisted).toBeVisible();
  await editor.getByRole('button', { name: 'تأیید حذف عکس' }).click();
  await expect(page.getByRole('img', { name: 'نمایهٔ پیش‌فرض' })).toBeVisible();
  await page.reload();
  await expect(persisted).toHaveCount(0);
  await expect(page.getByRole('img', { name: 'نمایهٔ پیش‌فرض' })).toBeVisible();
});
