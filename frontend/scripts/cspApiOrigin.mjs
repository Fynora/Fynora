// Runs after crawlPolicy.mjs (see package.json's "build" script). admin-portal/scripts has a copy of
// this file; keep the two in step.
//
// Makes the Content-Security-Policy in dist/_headers allow exactly one API host: the one this build
// talks to. Security finding FYN-11: public/_headers used to list the production API AND the dev API
// in connect-src, so production pages let a script send data to dev-api.fynora.net, a host with
// weaker protection than production.
//
// public/_headers names only the production API. This step leaves that alone for a production build
// and, for any other build, puts that build's own API origin in its place:
//
//   VITE_API_BASE_URL                      connect-src gets
//   https://api.fynora.net (production)    https://api.fynora.net   (file unchanged)
//   https://dev-api.fynora.net (dev)       https://dev-api.fynora.net
//   unset                                  no API host: src/api/client.ts then calls the same
//                                          origin ('/api/v1'), which 'self' already covers
//
// A value that is not an absolute http(s) URL fails the build. src/api/client.ts would turn such a
// value into a relative path and every API call would fail, so the build is already broken; failing
// here says why instead of shipping it.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const PRODUCTION_API_ORIGIN = 'https://api.fynora.net';

/** The origin connect-src must allow for API calls, or null when the app calls its own origin. */
export function apiOriginFor(env) {
  const raw = (env.VITE_API_BASE_URL ?? '').trim();
  if (raw === '') return null;
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`cspApiOrigin: VITE_API_BASE_URL is not an absolute URL: "${raw}"`);
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error(`cspApiOrigin: VITE_API_BASE_URL must be http(s), got "${url.protocol}"`);
  }
  return url.origin;
}

/**
 * Returns the _headers text with the production API origin in connect-src replaced by `origin`, or
 * removed when `origin` is null. Throws unless there is exactly one Content-Security-Policy line and
 * its connect-src names the production API exactly once, so a reworded file cannot slip through
 * with the wrong host left in place.
 */
export function withApiOrigin(headersText, origin) {
  const lines = headersText.split('\n');
  const cspAt = lines.flatMap((line, i) => (/^\s+Content-Security-Policy\s*:/i.test(line) ? [i] : []));
  if (cspAt.length !== 1) {
    throw new Error(`cspApiOrigin: expected one Content-Security-Policy line in _headers, found ${cspAt.length}`);
  }
  const line = lines[cspAt[0]];
  const colon = line.indexOf(':');
  const directives = line.slice(colon + 1).split(';');
  const connectAt = directives.findIndex((d) => /^\s*connect-src\s/i.test(d));
  if (connectAt === -1) throw new Error('cspApiOrigin: the Content-Security-Policy has no connect-src');

  const sources = directives[connectAt].trim().split(/\s+/);
  const prodCount = sources.filter((s) => s === PRODUCTION_API_ORIGIN).length;
  if (prodCount !== 1) {
    throw new Error(`cspApiOrigin: connect-src must name ${PRODUCTION_API_ORIGIN} once, found ${prodCount}`);
  }
  const next = sources.flatMap((s) => {
    if (s !== PRODUCTION_API_ORIGIN) return [s];
    return origin === null ? [] : [origin];
  });
  // Drop a duplicate if the build's origin was already listed for another reason.
  const deduped = next.filter((s, i) => next.indexOf(s) === i);
  directives[connectAt] = ` ${deduped.join(' ')}`;
  lines[cspAt[0]] = line.slice(0, colon + 1) + directives.join(';');
  return lines.join('\n');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const distDir = path.join(path.dirname(path.dirname(fileURLToPath(import.meta.url))), 'dist');
  const headersPath = path.join(distDir, '_headers');
  const origin = apiOriginFor(process.env);
  // Read and handle ENOENT rather than check existence first, so the file cannot change between
  // the check and the read.
  let before;
  try {
    before = fs.readFileSync(headersPath, 'utf-8');
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      throw new Error('cspApiOrigin: dist/_headers not found -- run `vite build` first.');
    }
    throw err;
  }
  const after = withApiOrigin(before, origin);
  if (after !== before) fs.writeFileSync(headersPath, after);
  console.log(`cspApiOrigin: connect-src API host -> ${origin ?? 'none (same origin)'}`);
}
