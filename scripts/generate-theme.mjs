import { readFile, writeFile } from 'node:fs/promises';
const tokens = JSON.parse(
  await readFile(new URL('../designs/system/tokens.json', import.meta.url), 'utf8'),
);
const c = tokens.colors;
const semantic = {
  background: c.background,
  foreground: c.foreground,
  primary: c.primary,
  'primary-foreground': c['primary-foreground'],
  secondary: c.surface,
  'secondary-foreground': c.foreground,
  muted: c.surface,
  'muted-foreground': c.muted,
  accent: c.surface,
  'accent-foreground': c.foreground,
  border: c.border,
  input: c.muted,
  ring: c.court,
  destructive: c.destructive ?? '#B42318',
  'destructive-foreground': c['destructive-foreground'] ?? '#FFFFFF',
  'destructive-surface': c['destructive-surface'] ?? '#FEF3F2',
  popover: c.background,
  'popover-foreground': c.foreground,
  card: c.background,
  'card-foreground': c.foreground,
};
const css = `/* Generated from designs/system/tokens.json. */
@import "tailwindcss";
:root {
${Object.entries(semantic)
  .map(([key, value]) => `  --${key}: ${value};`)
  .join('\n')}
  --radius: 0.5rem;
}
@theme inline {
${Object.keys(semantic)
  .map((key) => `  --color-${key}: var(--${key});`)
  .join('\n')}
  --font-sans: var(--font-vazirmatn), Tahoma, sans-serif;
  --radius-lg: 0.5rem;
  --radius-md: 0.375rem;
  --radius-sm: 0.25rem;
}
@layer base {
  body { @apply bg-background font-sans text-foreground; }
  * { @apply border-border; }
}
`;
await writeFile(new URL('../apps/web/src/app/globals.css', import.meta.url), css);
