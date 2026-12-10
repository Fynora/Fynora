import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Pins the Strict-Transport-Security value Cloudflare Pages is told to send (FYN-14).
 *
 * Two years (63072000 s) is the long-standing recommendation for a site that is HTTPS-only.
 * `includeSubDomains` was already here and stays. `preload` is deliberately absent: adding it, or
 * submitting the domain to the browser preload list, is the owner's decision and is hard to undo.
 *
 * The header must also stay inside the single `/*` block. A second `/*` block made a real
 * Cloudflare preview drop the first block's headers (no CSP, no HSTS) -- see
 * docs/operations/deployment/deployment-guide.md.
 *
 * Note: the live value can still differ from this file. Cloudflare's zone-level HSTS setting, when
 * it is on, replaces whatever the origin or `_headers` sends.
 */
const headersFile = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../public/_headers'), 'utf-8');
const lines = headersFile.split('\n');
const isPathLine = (l: string) => /^\S/.test(l) && !l.startsWith('#');

describe('public/_headers Strict-Transport-Security', () => {
  it('has exactly one /* block', () => {
    expect(lines.filter((l) => l.trim() === '/*')).toHaveLength(1);
  });

  it('sends HSTS for two years with includeSubDomains and without preload, inside the /* block', () => {
    const start = lines.findIndex((l) => l.trim() === '/*');
    const end = lines.findIndex((l, i) => i > start && isPathLine(l));
    const block = lines.slice(start, end === -1 ? undefined : end);

    const hsts = block.filter((l) => /^\s+Strict-Transport-Security:/i.test(l));
    expect(hsts).toEqual(['  Strict-Transport-Security: max-age=63072000; includeSubDomains']);
  });

  it('sets HSTS nowhere else in the file, and never with preload', () => {
    const hsts = lines.filter((l) => /^\s+Strict-Transport-Security:/i.test(l));
    expect(hsts).toHaveLength(1);
    // Scoped to the HSTS line: a later `Link: <...>; rel=preload` header or a comment mentioning
    // preload is legitimate and must not fail this test.
    expect(hsts.filter((l) => /preload/i.test(l))).toEqual([]);
  });
});
