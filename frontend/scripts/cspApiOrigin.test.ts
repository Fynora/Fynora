import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PRODUCTION_API_ORIGIN, apiOriginFor, withApiOrigin } from './cspApiOrigin.mjs';

const realHeaders = fs.readFileSync(path.join(__dirname, '..', 'public', '_headers'), 'utf-8');

function connectSrc(headersText: string): string[] {
  const line = headersText.split('\n').find((l) => /^\s+Content-Security-Policy\s*:/i.test(l));
  if (!line) throw new Error('no CSP line');
  const directive = line
    .slice(line.indexOf(':') + 1)
    .split(';')
    .map((d) => d.trim())
    .find((d) => d.startsWith('connect-src '));
  if (!directive) throw new Error('no connect-src');
  return directive.split(/\s+/).slice(1);
}

describe('public/_headers (FYN-11)', () => {
  it('names the production API in connect-src and no dev API', () => {
    const sources = connectSrc(realHeaders);
    expect(sources).toContain(PRODUCTION_API_ORIGIN);
    expect(sources.filter((s) => s.includes('dev-api'))).toEqual([]);
  });
});

describe('apiOriginFor', () => {
  it('returns the origin of an absolute URL, path dropped', () => {
    expect(apiOriginFor({ VITE_API_BASE_URL: 'https://api.fynora.net/api/v1/' })).toBe('https://api.fynora.net');
    expect(apiOriginFor({ VITE_API_BASE_URL: 'https://dev-api.fynora.net' })).toBe('https://dev-api.fynora.net');
    expect(apiOriginFor({ VITE_API_BASE_URL: ' https://dev-api.fynora.net ' })).toBe('https://dev-api.fynora.net');
    expect(apiOriginFor({ VITE_API_BASE_URL: 'http://localhost:8080' })).toBe('http://localhost:8080');
  });

  it('returns null when unset or blank, because the app then calls its own origin', () => {
    expect(apiOriginFor({})).toBeNull();
    expect(apiOriginFor({ VITE_API_BASE_URL: '' })).toBeNull();
    expect(apiOriginFor({ VITE_API_BASE_URL: '   ' })).toBeNull();
  });

  it('fails the build for a value the API client could not use', () => {
    expect(() => apiOriginFor({ VITE_API_BASE_URL: 'api.fynora.net' })).toThrow(/not an absolute URL/);
    expect(() => apiOriginFor({ VITE_API_BASE_URL: 'ftp://api.fynora.net' })).toThrow(/must be http/);
  });
});

describe('withApiOrigin on the real _headers', () => {
  it('leaves a production build byte-for-byte unchanged', () => {
    expect(withApiOrigin(realHeaders, PRODUCTION_API_ORIGIN)).toBe(realHeaders);
  });

  it('gives a dev build the dev API and not the production API', () => {
    const out = withApiOrigin(realHeaders, 'https://dev-api.fynora.net');
    const sources = connectSrc(out);
    expect(sources).toContain('https://dev-api.fynora.net');
    expect(sources).not.toContain(PRODUCTION_API_ORIGIN);
    // Every other source survives, in order.
    expect(sources.filter((s) => s !== 'https://dev-api.fynora.net')).toEqual(
      connectSrc(realHeaders).filter((s) => s !== PRODUCTION_API_ORIGIN),
    );
  });

  it('removes the API host when the build calls its own origin', () => {
    const sources = connectSrc(withApiOrigin(realHeaders, null));
    expect(sources).not.toContain(PRODUCTION_API_ORIGIN);
    expect(sources[0]).toBe("'self'");
  });

  it('changes only the CSP line', () => {
    const before = realHeaders.split('\n');
    const after = withApiOrigin(realHeaders, 'https://dev-api.fynora.net').split('\n');
    expect(after.length).toBe(before.length);
    const changed = after.flatMap((l, i) => (l === before[i] ? [] : [i]));
    expect(changed).toHaveLength(1);
    expect(after[changed[0]]).toMatch(/^\s+Content-Security-Policy:/);
    // Other directives are untouched.
    const rest = (l: string) => l.split(';').filter((d) => !d.trim().startsWith('connect-src'));
    expect(rest(after[changed[0]])).toEqual(rest(before[changed[0]]));
  });
});

describe('withApiOrigin refuses files it cannot edit safely', () => {
  const csp = (connect: string) => `/*\n  Content-Security-Policy: default-src 'self'; connect-src ${connect}; object-src 'none'\n`;

  it('does not list the same host twice', () => {
    const out = withApiOrigin(csp(`'self' ${PRODUCTION_API_ORIGIN} https://dev-api.fynora.net`), 'https://dev-api.fynora.net');
    expect(connectSrc(out)).toEqual(["'self'", 'https://dev-api.fynora.net']);
  });

  it('throws with no CSP line, or two', () => {
    expect(() => withApiOrigin('/*\n  X-Frame-Options: DENY\n', null)).toThrow(/found 0/);
    expect(() => withApiOrigin(csp(PRODUCTION_API_ORIGIN) + csp(PRODUCTION_API_ORIGIN), null)).toThrow(/found 2/);
  });

  it('throws when connect-src is missing', () => {
    expect(() => withApiOrigin("/*\n  Content-Security-Policy: default-src 'self'\n", null)).toThrow(/no connect-src/);
  });

  it('throws when connect-src does not name the production API exactly once', () => {
    expect(() => withApiOrigin(csp("'self'"), null)).toThrow(/found 0/);
    expect(() => withApiOrigin(csp(`${PRODUCTION_API_ORIGIN} ${PRODUCTION_API_ORIGIN}`), null)).toThrow(/found 2/);
    // A host that merely starts with the production origin is not a match.
    expect(() => withApiOrigin(csp(`${PRODUCTION_API_ORIGIN}.evil.example`), null)).toThrow(/found 0/);
  });
});
