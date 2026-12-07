import { test, expect } from '@playwright/test';
import { messages } from '../src/locales/fa-IR';
const a = 'A'.repeat(43),
  b = 'B'.repeat(43);
const submit = 'ذخیرهٔ رمز عبور تازه';
const checks = '**/api/v1/auth/password-reset-checks',
  resets = '**/api/v1/auth/password-resets';
const success = {
  status: 'reset',
  destination: '/signin',
  userId: 'target',
  incomingSessionInvalidated: false,
};
async function ready(page: import('@playwright/test').Page) {
  await page.route(checks, (r) => r.fulfill({ status: 202, json: { valid: true } }));
  await page.goto('/password/reset#' + a);
  await expect(page.getByLabel('رمز عبور تازه', { exact: true })).toBeVisible();
  await expect(page).toHaveURL('/password/reset');
  await expect(page).toHaveTitle('تندر');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
}
async function fill(page: import('@playwright/test').Page, password = 'Newpass2!') {
  await page.getByLabel('رمز عبور تازه', { exact: true }).fill(password);
  await page.getByLabel('تکرار رمز عبور تازه', { exact: true }).fill(password);
}
test('reset policy/confirmation, password managers, show-hide, duplicate protection and clear success', async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await ready(page);
  const input = page.getByLabel('رمز عبور تازه', { exact: true });
  await expect(input).toHaveAttribute('autocomplete', 'new-password');
  await expect(input).toHaveAttribute('type', 'password');
  await page.getByRole('button', { name: 'نمایش رمز عبور', exact: true }).first().click();
  await expect(input).toHaveAttribute('type', 'text');
  await fill(page, 'bad');
  await page.getByRole('button', { name: submit }).click();
  await expect(input).toBeFocused();
  await expect(input).toHaveAttribute('aria-invalid', 'true');
  await fill(page);
  await page.getByLabel('تکرار رمز عبور تازه', { exact: true }).fill('Otherpass3!');
  await page.getByRole('button', { name: submit }).click();
  await expect(page.getByLabel('تکرار رمز عبور تازه', { exact: true })).toBeFocused();
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  let calls = 0;
  await page.route(resets, async (route) => {
    calls++;
    await gate;
    await route.fulfill({ status: 202, json: success });
  });
  await fill(page);
  await page.getByRole('button', { name: submit }).click();
  await expect(input).toHaveValue('');
  await expect(input).toBeDisabled();
  await expect(page.getByRole('button', { name: messages.authBack, exact: true })).toBeDisabled();
  await page.locator('form').dispatchEvent('submit');
  await expect.poll(() => calls).toBe(1);
  release();
  await expect(page.getByRole('status')).toContainText('رمز عبور تغییر کرد');
  await expect(page.getByRole('link', { name: messages.authBack, exact: true })).toHaveAttribute(
    'href',
    '/signin',
  );
  await expect(page.locator('input[type=password]')).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'ورود', exact: true })).toHaveAttribute(
    'href',
    '/signin',
  );
  await page.screenshot({
    path: info.outputPath('tender-reset-success.png'),
    fullPage: true,
  });
  expect(errors).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
test('fragment replacement rejects stale inspections, no-token navigation/reload and lifecycle clear secrets', async ({
  page,
}, info) => {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  await page.route(checks, async (route) => {
    if (route.request().postDataJSON().token === a) {
      await gate;
      await route.fulfill({ status: 202, json: { valid: false } }).catch(() => {});
    } else await route.fulfill({ status: 202, json: { valid: true } });
  });
  await page.goto('/password/reset?from=signup#' + a);
  await expect(page.getByRole('status')).toContainText('در حال بررسی');
  await expect(page.getByRole('button', { name: messages.authBack, exact: true })).toBeDisabled();
  await expect(page).toHaveURL('/password/reset');
  await page.evaluate((proof) => {
    location.hash = proof;
  }, b);
  await expect(page.getByLabel('رمز عبور تازه', { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: messages.authBack, exact: true })).toHaveAttribute(
    'href',
    '/signin',
  );
  release();
  await fill(page);
  await page.screenshot({
    path: info.outputPath('tender-reset-form.png'),
    fullPage: true,
  });
  const stored = await page.evaluate(() =>
    JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage)]),
  );
  expect(stored).not.toContain(b);
  expect(stored).not.toContain('Newpass2!');
  const durable = await page.evaluate(
    () =>
      new Promise<string>((resolve, reject) => {
        const request = indexedDB.open('tender-auth-lifecycle', 1);
        request.onerror = () => reject(new Error('Cannot inspect auth state'));
        request.onsuccess = () => {
          const db = request.result;
          const transaction = db.transaction('state', 'readonly');
          const read = transaction.objectStore('state').getAll();
          read.onsuccess = () => {
            resolve(JSON.stringify(read.result));
            db.close();
          };
          read.onerror = () => reject(new Error('Cannot inspect auth state'));
        };
      }),
  );
  expect(durable).not.toContain(b);
  expect(durable).not.toContain('Newpass2!');
  await page.evaluate(() =>
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })),
  );
  await page.evaluate(() =>
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })),
  );
  await expect(page.getByLabel('ایمیل', { exact: true })).toBeVisible();
  await page.evaluate((proof) => {
    location.hash = proof;
  }, b);
  await expect(page.getByLabel('رمز عبور تازه', { exact: true })).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new PopStateEvent('popstate')));
  await expect(page.getByLabel('ایمیل', { exact: true })).toBeVisible();
  await page.evaluate((proof) => {
    location.hash = proof;
  }, b);
  await expect(page.getByLabel('رمز عبور تازه', { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('ایمیل', { exact: true })).toBeVisible();
});
for (const failure of ['network', '503', 'malformed', 'unchanged', 'invalid'] as const) {
  test(`reset ${failure} gives accurate retry/fresh recovery and clears both passwords`, async ({
    page,
  }) => {
    await ready(page);
    await page.route(resets, (r) =>
      failure === 'network'
        ? r.abort('timedout')
        : r.fulfill({
            status: failure === '503' ? 503 : 202,
            json: failure === 'malformed' ? {} : { status: failure },
          }),
    );
    await fill(page);
    await page.getByRole('button', { name: submit }).click();
    if (failure === 'invalid') {
      await expect(page.getByRole('status')).toContainText('این پیوند معتبر نیست');
      await page.getByRole('button', { name: 'درخواست ایمیل بازیابی', exact: true }).click();
      await expect(page.getByLabel('ایمیل', { exact: true })).toBeVisible();
    } else {
      await expect(page.getByLabel('رمز عبور تازه', { exact: true })).toHaveValue('');
      await expect(page.getByLabel('تکرار رمز عبور تازه', { exact: true })).toHaveValue('');
      await expect(page.getByRole('button', { name: submit })).toBeEnabled();
      await expect(
        page.getByText(
          failure === 'unchanged'
            ? 'رمز عبور تازه باید با رمز عبور فعلی متفاوت باشد.'
            : /نتیجهٔ تغییر رمز عبور تأیید نشد/,
        ),
      ).toBeVisible();
    }
  });
}
test('inspection unavailable is retryable without automatically submitting reset', async ({
  page,
}) => {
  let attempts = 0,
    mutations = 0;
  await page.route(checks, (r) =>
    r.fulfill({ status: ++attempts === 1 ? 503 : 202, json: { valid: true } }),
  );
  await page.route(resets, () => {
    mutations++;
  });
  await page.goto('/password/reset#' + a);
  await expect(page.getByRole('status')).toContainText('بررسی پیوند ممکن نشد');
  await page.getByRole('button', { name: 'بررسی دوبارهٔ پیوند' }).click();
  await expect(page.getByLabel('رمز عبور تازه', { exact: true })).toBeVisible();
  expect(mutations).toBe(0);
});

test('coordination failure prevents submission; post-commit storage failure reports committed reset', async ({
  page,
}) => {
  await ready(page);
  let mutations = 0;
  await page.route(resets, async (route) => {
    mutations++;
    await page.evaluate(() => {
      IDBDatabase.prototype.transaction = function () {
        throw new Error('Synthetic unavailable storage');
      };
    });
    await route.fulfill({ status: 202, json: { ...success, incomingSessionInvalidated: true } });
  });
  await fill(page);
  await page.getByRole('button', { name: submit }).click();
  await expect(page.getByRole('status')).toContainText('رمز عبور در سرور تغییر کرد');
  expect(mutations).toBe(1);
  await expect(page.getByLabel('رمز عبور تازه', { exact: true })).toHaveCount(0);
});
test('missing browser mutex fails closed before a cookie-changing request', async ({ page }) => {
  await ready(page);
  let calls = 0;
  await page.route(resets, () => {
    calls++;
  });
  await page.evaluate(() =>
    Object.defineProperty(navigator, 'locks', { value: undefined, configurable: true }),
  );
  await fill(page);
  await page.getByRole('button', { name: submit }).click();
  await expect(page.getByRole('status')).toContainText('تغییر رمز عبور ارسال نشد');
  expect(calls).toBe(0);
});
test('slow cookie response shows uncertainty while keeping duplicate submit and cross-tab ordering locked', async ({
  page,
}) => {
  await ready(page);
  await page.clock.install();
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  let arrived!: () => void;
  const started = new Promise<void>((r) => (arrived = r));
  await page.route(resets, async (route) => {
    arrived();
    await gate;
    await route.fulfill({ status: 202, json: success });
  });
  await fill(page);
  await page.getByRole('button', { name: submit }).click();
  await started;
  await page.clock.fastForward(20001);
  await expect(page.getByRole('status')).toContainText('پاسخ سرور هنوز نرسیده است');
  await expect(page.getByRole('button', { name: 'در حال تغییر رمز عبور…' })).toBeDisabled();
  release();
  await expect(page.getByRole('status')).toContainText('رمز عبور تغییر کرد');
});

test('replacing proof during submission rejects its late view result and enables the new explicit reset after settlement', async ({
  page,
}) => {
  await ready(page);
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  let arrived!: () => void;
  const started = new Promise<void>((r) => (arrived = r));
  let calls = 0;
  await page.route(resets, async (route) => {
    calls++;
    if (calls === 1) {
      arrived();
      await gate;
    }
    await route.fulfill({ status: 202, json: success });
  });
  await fill(page);
  await page.getByRole('button', { name: submit }).click();
  await started;
  await page.evaluate((proof) => {
    location.hash = proof;
  }, b);
  await expect(page.getByLabel('رمز عبور تازه', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: submit })).toBeDisabled();
  release();
  await expect(page.getByRole('button', { name: submit })).toBeEnabled();
  await expect(page.getByRole('status')).not.toContainText('رمز عبور تغییر کرد');
  await fill(page);
  await page.getByRole('button', { name: submit }).click();
  await expect(page.getByRole('status')).toContainText('رمز عبور تغییر کرد');
  expect(calls).toBe(2);
});
