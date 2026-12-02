// Run after a successful initial install. Pin the versions actually resolved,
// then refresh pnpm-lock.yaml using `pnpm install --offline --lockfile-only`.
import { readFile, writeFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
const root = resolve(import.meta.dirname, '..');
const directories = [root];
for (const parent of ['apps', 'packages']) {
  for (const entry of await readdir(resolve(root, parent), { withFileTypes: true })) {
    if (entry.isDirectory()) directories.push(resolve(root, parent, entry.name));
  }
}
const updates = [];
for (const directory of directories) {
  const file = resolve(directory, 'package.json');
  const manifest = JSON.parse(await readFile(file, 'utf8'));
  for (const group of ['dependencies', 'devDependencies']) {
    for (const [name, specifier] of Object.entries(manifest[group] ?? {})) {
      if (specifier.startsWith('workspace:')) continue;
      const installed = JSON.parse(
        await readFile(resolve(directory, 'node_modules', name, 'package.json'), 'utf8'),
      );
      if (!installed.version) throw new Error(`Missing resolved version for ${name}`);
      manifest[group][name] = installed.version;
    }
  }
  updates.push({ file, manifest });
}
// Validate every package before writing any manifests.
for (const { file, manifest } of updates)
  await writeFile(file, `${JSON.stringify(manifest, null, 2)}\n`);
console.info(`Pinned resolved dependency versions in ${updates.length} workspace manifests.`);
