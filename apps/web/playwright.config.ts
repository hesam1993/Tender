import { defineConfig } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
process.env.TENDER_E2E_SCHEMA_FILE ||= join(tmpdir(), `tender-e2e-${randomUUID()}.json`);
export default defineConfig({
  testDir: './e2e',
  workers: 1,
  timeout: 30000,
  reporter: 'list',
  outputDir: '/private/tmp/tender-playwright-results',
  use: { baseURL: 'http://127.0.0.1:3000', channel: 'chrome' },
  projects: [
    { name: 'desktop', use: { viewport: { width: 1280, height: 900 } } },
    {
      name: 'mobile',
      use: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true },
    },
  ],
  webServer: [
    ...(process.env.TEST_DATABASE_URL
      ? [
          {
            command: 'exec node ../api/test/browser-session.fixture.mjs',
            gracefulShutdown: { signal: 'SIGTERM' as const, timeout: 10000 },
            url: 'http://127.0.0.1:3001/api/v1/health/live',
            reuseExistingServer: false,
          },
        ]
      : []),
    {
      command: 'pnpm dev',
      url: 'http://127.0.0.1:3000',
      reuseExistingServer: !process.env.CI,
    },
  ],
});
