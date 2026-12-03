import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';

/**
 * The More tab is built on first use. A jump straight to one of its screens, without
 * `initial: false`, makes that screen the stack's only one: no back button, and the More menu (with
 * Settings and sign out) cannot be reached until the app restarts. Seen on a phone, 2026-12-01.
 * useAppPathDeepLink.integration.test.tsx shows both outcomes against the real router.
 */
function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

/** Every `navigate('More', ...)` call in the source, its arguments up to the closing bracket. */
function jumpsIntoMore(source: string): string[] {
  const out: string[] = [];
  for (const m of source.matchAll(/(?:navigate|jumpTo|push|replace)\(\s*['"]More['"]\s*,/g)) {
    let depth = 1;
    let i = m.index + m[0].length;
    for (; i < source.length && depth > 0; i += 1) {
      if (source[i] === '(') depth += 1;
      if (source[i] === ')') depth -= 1;
    }
    out.push(source.slice(m.index, i));
  }
  return out;
}

// A comment that mentions the call is not one.
const withoutComments = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

const root = join(__dirname, '..');
const jumps = sources(root).flatMap((path) =>
  jumpsIntoMore(withoutComments(readFileSync(path, 'utf8'))).map((call) => ({ file: path.slice(root.length + 1), call })));

describe('jumps into the More tab', () => {
  it('are all found by this test', () => {
    expect(jumps.length).toBeGreaterThanOrEqual(25);
  });

  it('keep the More menu underneath', () => {
    expect(jumps.filter(({ call }) => !call.includes('initial: false') && !call.includes("screen: 'MoreHome'"))).toEqual([]);
  });
});
