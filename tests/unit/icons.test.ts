import { readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const root = new URL('../../', import.meta.url);
const html = readFileSync(new URL('index.html', root), 'utf8');
const symbols = new Set(
  [...html.matchAll(/<symbol\s+id="(i-[a-z-]+)"/g)].map((match) => match[1]!),
);

it('defines every icon the interface uses', () => {
  const sources = readdirSync(new URL('src/ui/', root))
    .filter((name) => name.endsWith('.ts'))
    .map((name) => readFileSync(new URL(`src/ui/${name}`, root), 'utf8'));
  const code = sources.join('\n');
  // An id built from parts cannot be checked here, or found by a search before removing an icon.
  expect(code).not.toMatch(/`i-\$\{/);
  const used = [...code.matchAll(/'(i-[a-z-]+)'/g), ...html.matchAll(/href="#(i-[a-z-]+)"/g)];
  const missing = [...new Set(used.map((match) => match[1]!))].filter((id) => !symbols.has(id));
  expect(used.length).toBeGreaterThan(20);
  expect(missing).toEqual([]);
});
