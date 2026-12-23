import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

it('keeps the header and meta content security policies the same', () => {
  const header = /Content-Security-Policy: (.*)/.exec(readFileSync('public/_headers', 'utf8'))![1]!;
  const meta = /Content-Security-Policy"\s+content="([^"]*)"/.exec(
    readFileSync('index.html', 'utf8'),
  )![1]!;
  // Browsers ignore frame-ancestors in a meta policy, so only the header has it.
  const shared = header.split('; ').filter((part) => !part.startsWith('frame-ancestors'));
  expect(meta.split('; ')).toEqual(shared);
});
