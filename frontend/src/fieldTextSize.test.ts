import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * iPhone and iPad Safari zoom the page in when a field with text under 16px is tapped, and do not
 * zoom back out. Sid saw it on the sign-in page on 2026-12-19. index.css raises the text of every
 * field to 16px on touch screens, whatever small size its classes give it on a computer.
 *
 * e2e/tests/user-portal/field-zoom.spec.ts measures the real pages. This is the quick guard: the
 * rule is there, and no field is written in a way that slips past it.
 */
const SRC = __dirname;
const css = readFileSync(join(SRC, 'index.css'), 'utf8');

const components = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
  .filter((file) => file.endsWith('.tsx') && !file.includes('.test.'));

/** The opening tag of every field, with the class names written in it. */
function fields(source: string): string[] {
  return source.match(/<(?:input|select|textarea|PasswordInput)\b[\s\S]*?(?:\/>|[^=]>)/g) ?? [];
}

describe('field text on touch screens', () => {
  it('is at least 16px for every small text class and for fields with no size of their own', () => {
    const touch = css.match(/@media \(pointer: coarse\) \{\s*input, textarea, select \{[\s\S]*?\n\}/)?.[0] ?? '';
    expect(touch).toMatch(/input, textarea, select \{ font-size: max\(16px, 1rem\); \}/);
    expect(touch).toMatch(/:is\(input, textarea, select\):is\(\.text-2xs, \.text-xs, \.text-sm\) \{ font-size: max\(16px, 1rem\); \}/);
  });

  it('leaves the hint inside an empty field at its own size, so a long one still fits', () => {
    expect(css).toMatch(/:is\(input, textarea\):is\(\.text-2xs, \.text-xs, \.text-sm\)::placeholder \{ font-size: 0\.875rem; \}/);
  });

  it('is not set in a way that rule cannot reach', () => {
    const escaping = components.flatMap((file) =>
      fields(readFileSync(join(SRC, file), 'utf8'))
        // A size for one screen width (sm:text-sm), a made-up size (text-[13px]) or an inline one.
        .filter((tag) => /[\w-]:text-(?:2xs|xs|sm)\b|\btext-\[[\d.]|fontSize/.test(tag))
        .map((tag) => `${file}: ${tag.slice(0, 80)}`));
    expect(escaping).toEqual([]);
  });

  it('finds the fields it is checking', () => {
    const total = components.reduce((n, file) => n + fields(readFileSync(join(SRC, file), 'utf8')).length, 0);
    expect(total).toBeGreaterThan(100);
  });
});
