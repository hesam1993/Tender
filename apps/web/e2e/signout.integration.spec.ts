import { test, expect, type Page } from '@playwright/test';
const origin = 'http://127.0.0.1:3000';
const actor = 'browser-session@example.test';
const other = 'browser-other@example.test';
async function login(page: Page, email = actor) {
  await page.goto('/signin');
  await page.getByLabel('ایمیل', { exact: true }).fill(email);
  await page.getByLabel('رمز عبور', { exact: true }).fill('Abcdef1!');
  await page.getByRole('button', { name: 'ورود', exact: true }).click();
  await expect(page).toHaveURL('/account');
  await expect(page.getByText(email, { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'خروج از حساب', exact: true })).toBeVisible();
}
const pending = (page: Page) =>
  page.getByText(
    'برنامه قفل شده است. خروج از سرور در انتظار اتصال است؛ پیش از دسترسی دوباره، خروج تکمیل می‌شود.',
    { exact: true },
  );
const storageFailure = (page: Page) => page.getByText(/ذخیره یا خواندن درخواست خروج ممکن نشد/);
test.beforeEach(() => {
  test.skip(!process.env.TEST_DATABASE_URL, 'Requires the isolated real API fixture');
});

test('online sign-out expires the cookie, clears private state and preserves another device session', async ({
  page,
  context,
  playwright,
}) => {
  const device = await playwright.request.newContext({ baseURL: origin });
  try {
    expect(
      (
        await device.post('/api/v1/auth/sign-in', {
          headers: { Origin: origin },
          data: { email: actor, password: 'Abcdef1!' },
        })
      ).status(),
    ).toBe(200);
    await login(page);
    const old = (await context.cookies()).filter((cookie) => cookie.name.endsWith('session_token'));
    expect(old.length).toBe(1);
    await page.getByRole('button', { name: 'خروج از حساب', exact: true }).click();
    await expect(page).toHaveURL('/signin');
    await expect(page.getByText(actor, { exact: true })).toHaveCount(0);
    expect((await context.cookies()).some((cookie) => cookie.name.endsWith('session_token'))).toBe(
      false,
    );
    expect((await device.get('/api/v1/auth/current-session')).status()).toBe(200);
    const stale = await device.get('/api/v1/auth/current-session', {
      headers: { Cookie: old.map((cookie) => `${cookie.name}=${cookie.value}`).join('; ') },
    });
    expect(stale.status()).toBe(401);
    await page.goBack();
    await expect(page.getByText(actor, { exact: true })).toHaveCount(0);
    await page.goto('/account');
    await expect(page.getByText(actor, { exact: true })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'ورود', exact: true })).toBeVisible();
    await page.evaluate(() =>
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })),
    );
    await expect(page.getByRole('link', { name: 'ورود', exact: true })).toBeVisible();
    await expect(page.getByText(actor, { exact: true })).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole('link', { name: 'ورود', exact: true })).toBeVisible();
  } finally {
    await device.dispose();
  }
});

test('offline sign-out stays locked through reload and reconciles before any protected request', async ({
  page,
  context,
}) => {
  await login(page);
  let unavailable = true,
    protectedReads = 0;
  await page.route('**/api/v1/auth/sign-out', (route) =>
    unavailable ? route.abort('failed') : route.continue(),
  );
  await page.route('**/api/v1/auth/session-activity', (route) => {
    protectedReads++;
    return route.continue();
  });
  await page.route('**/api/v1/auth/current-session', (route) => {
    protectedReads++;
    return route.continue();
  });
  await context.setOffline(true);
  await page.getByRole('button', { name: 'خروج از حساب', exact: true }).click();
  await expect(pending(page)).toBeVisible();
  await expect(page.getByText(actor, { exact: true })).toHaveCount(0);
  const descriptors = await page.evaluate(() =>
    Object.keys(localStorage)
      .filter((key) => key.startsWith('tender.signout.pending.'))
      .map((key) => JSON.parse(localStorage.getItem(key)!)),
  );
  expect(descriptors.length).toBe(1);
  expect(Object.keys(descriptors[0]).sort()).toEqual([
    'installationId',
    'operationId',
    'sessionId',
    'userId',
    'version',
  ]);
  await context.setOffline(false);
  await page.reload();
  await expect(pending(page)).toBeVisible();
  expect(protectedReads).toBe(0);
  unavailable = false;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(pending(page)).toHaveCount(0);
  expect(protectedReads).toBe(0);
  expect((await page.request.get('/api/v1/auth/current-session')).status()).toBe(401);
  expect(
    await page.evaluate(() =>
      Object.keys(localStorage).filter((key) => key.startsWith('tender.signout.pending.')),
    ),
  ).toEqual([]);
});

test('a queued A logout after a different B login never expires B or restores B before reconciliation', async ({
  page,
  context,
}) => {
  await login(page);
  let unavailable = true;
  await page.route('**/api/v1/auth/sign-out', (route) =>
    unavailable ? route.abort('failed') : route.continue(),
  );
  await page.getByRole('button', { name: 'خروج از حساب', exact: true }).click();
  await expect(pending(page)).toBeVisible();
  // Simulate an older compatible client changing the cookie while the new app remains locally locked.
  expect(
    (
      await context.request.post('/api/v1/auth/sign-in', {
        headers: { Origin: origin },
        data: { email: other, password: 'Abcdef1!' },
      })
    ).status(),
  ).toBe(200);
  await expect(page.getByText(other, { exact: true })).toHaveCount(0);
  unavailable = false;
  const response = page.waitForResponse(
    (response) => response.url().endsWith('/api/v1/auth/sign-out') && response.status() === 200,
  );
  await page.getByRole('button', { name: 'تلاش دوباره برای خروج' }).click();
  const logout = await response;
  expect(logout.headers()['set-cookie']).toBeUndefined();
  await expect(pending(page)).toHaveCount(0);
  const current = await context.request.get('/api/v1/auth/current-session');
  expect(current.status()).toBe(200);
  expect((await current.json()).user.email).toBe(other);
  await expect(page.getByText(other, { exact: true })).toHaveCount(0);
});

test('cross-tab sign-in waits for the delayed logout cookie response before creating a new session', async ({
  page,
  context,
}) => {
  await login(page);
  const loginTab = await context.newPage();
  await loginTab.goto('/signin');
  await loginTab.getByLabel('ایمیل', { exact: true }).fill(other);
  await loginTab.getByLabel('رمز عبور', { exact: true }).fill('Abcdef1!');
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let reached!: () => void;
  const entered = new Promise<void>((resolve) => {
    reached = resolve;
  });
  await page.route('**/api/v1/auth/sign-out', async (route) => {
    const result = await route.fetch();
    reached();
    await gate;
    await route.fulfill({ response: result });
  });
  let signins = 0;
  await loginTab.route('**/api/v1/auth/sign-in', (route) => {
    signins++;
    return route.continue();
  });
  await page.getByRole('button', { name: 'خروج از حساب', exact: true }).click();
  await entered;
  await expect(pending(loginTab)).toBeVisible();
  await expect(loginTab.getByRole('button', { name: 'ورود', exact: true })).toBeDisabled();
  expect(signins).toBe(0);
  release();
  await expect(pending(loginTab)).toHaveCount(0);
  await expect(loginTab.getByRole('button', { name: 'ورود', exact: true })).toBeEnabled();
  await loginTab.getByRole('button', { name: 'ورود', exact: true }).click();
  await expect(loginTab).toHaveURL('/account');
  await expect(loginTab.getByText(other, { exact: true })).toBeVisible();
  expect(signins).toBe(1);
  await loginTab.reload();
  await expect(loginTab.getByText(other, { exact: true })).toBeVisible();
});

test('a pending intent locks other tabs and survives their reloads until server acknowledgment', async ({
  page,
  context,
}) => {
  await login(page);
  const tab = await context.newPage();
  await tab.goto('/account');
  await expect(tab.getByText(actor, { exact: true })).toBeVisible();
  let unavailable = true;
  await context.route('**/api/v1/auth/sign-out', (route) =>
    unavailable ? route.abort('failed') : route.continue(),
  );
  await page.getByRole('button', { name: 'خروج از حساب', exact: true }).click();
  await expect(pending(tab)).toBeVisible();
  await expect(tab.getByText(actor, { exact: true })).toHaveCount(0);
  await tab.reload();
  await expect(pending(tab)).toBeVisible();
  unavailable = false;
  await tab.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(pending(tab)).toHaveCount(0);
  await expect(pending(page)).toHaveCount(0);
  expect((await tab.request.get('/api/v1/auth/current-session')).status()).toBe(401);
});

test('IndexedDB failure preserves the fallback intent and fails closed across reload until storage recovers', async ({
  page,
}) => {
  await login(page);
  await expect(page.getByRole('textbox', { name: 'نام نمایشی', exact: true })).toBeVisible();
  const deny = () => {
    if (localStorage.getItem('test.deny-auth-idb') === 'yes') {
      const original = IDBDatabase.prototype.transaction;
      IDBDatabase.prototype.transaction = function (
        ...args: Parameters<IDBDatabase['transaction']>
      ) {
        if (this.name === 'tender-auth-lifecycle') throw new Error('Synthetic storage denial');
        return original.apply(this, args);
      };
    }
  };
  await page.addInitScript(deny);
  await page.evaluate(() => localStorage.setItem('test.deny-auth-idb', 'yes'));
  await page.evaluate(deny);
  await page.getByRole('button', { name: 'خروج از حساب', exact: true }).click();
  await expect(storageFailure(page)).toBeVisible();
  await expect(page.getByText(actor, { exact: true })).toHaveCount(0);
  await page.reload();
  await expect(storageFailure(page)).toBeVisible();
  await expect(page.getByText(actor, { exact: true })).toHaveCount(0);
  await page.evaluate(() => localStorage.removeItem('test.deny-auth-idb'));
  await page.reload();
  await expect(storageFailure(page)).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'ورود', exact: true })).toBeVisible();
  expect((await page.request.get('/api/v1/auth/current-session')).status()).toBe(401);
});

test('denied localStorage cannot discard the primary intent or restore private access after reload', async ({
  page,
}) => {
  await login(page);
  await expect(page.getByRole('textbox', { name: 'نام نمایشی', exact: true })).toBeVisible();
  const deny = () => {
    const originalGet = Storage.prototype.getItem,
      originalSet = Storage.prototype.setItem,
      originalKey = Storage.prototype.key;
    Object.defineProperty(window, 'localStorage', {
      get() {
        return new Proxy({} as Storage, {
          get(_target, key) {
            if (key === 'getItem') return originalGet;
            if (key === 'setItem') return originalSet;
            if (key === 'key') return originalKey;
            throw new Error('Synthetic fallback storage denial');
          },
        });
      },
    });
  };
  // Deny the fallback after account setup. IndexedDB remains available for the pending record.
  await page.evaluate(deny);
  await page.getByRole('button', { name: 'خروج از حساب', exact: true }).click();
  await expect(storageFailure(page)).toBeVisible();
  await page.reload();
  await expect(page.getByText(actor, { exact: true })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'ورود', exact: true })).toBeVisible();
  expect((await page.request.get('/api/v1/auth/current-session')).status()).toBe(401);
});

test('corrupt durable state is not silently reset or used to authorize private access', async ({
  page,
}) => {
  await login(page);
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('tender-auth-lifecycle', 1);
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const transaction = open.result.transaction('state', 'readwrite');
          transaction.objectStore('state').put({ version: 999, pending: [] }, 'current');
          transaction.oncomplete = () => {
            open.result.close();
            resolve();
          };
          transaction.onerror = () => reject(transaction.error);
        };
      }),
  );
  await page.reload();
  await expect(storageFailure(page)).toBeVisible();
  await expect(page.getByText(actor, { exact: true })).toHaveCount(0);
});
