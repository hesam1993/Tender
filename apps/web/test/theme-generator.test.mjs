import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

test('theme generation carries design tokens into control utilities', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'tender-theme-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const directory of ['scripts', 'designs/system', 'apps/web/src/app']) {
    await mkdir(join(root, directory), { recursive: true });
  }
  const generator = join(root, 'scripts/generate-theme.mjs');
  await copyFile(new URL('../../../scripts/generate-theme.mjs', import.meta.url), generator);

  const tokens = {
    colors: {
      background: '#FFFFFF',
      foreground: '#234132',
      muted: '#65736B',
      primary: '#D7F56A',
      'primary-foreground': '#163D30',
      border: '#DCE3DD',
      surface: '#F5F8F4',
      court: '#235B43',
      line: '#BDD4BE',
    },
    typography: {
      button: { size: 15, lineHeight: 22, weight: 650 },
      'mobile-heading': { size: 36, lineHeight: 40, weight: 600 },
      'desktop-heading': { size: 64, lineHeight: 70, weight: 600 },
    },
    sizes: { 'control-height': 52 },
    radii: { control: 10 },
  };
  await writeFile(join(root, 'designs/system/tokens.json'), JSON.stringify(tokens));
  execFileSync(process.execPath, [generator]);

  const css = await readFile(join(root, 'apps/web/src/app/globals.css'), 'utf8');
  assert.match(css, /--text-button-label: 0\.9375rem;/);
  assert.match(css, /--text-button-label--line-height: 1\.375rem;/);
  assert.match(css, /--text-button-label--font-weight: 650;/);
  assert.match(css, /--spacing-control: 3\.25rem;/);
  assert.match(css, /--radius-lg: 0\.625rem;/);
  assert.match(css, /--selection: #234132;/);
  assert.match(css, /--color-selection: var\(--selection\);/);
});
