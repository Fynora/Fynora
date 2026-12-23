import { describe, expect, it } from 'vitest';
import { homeFilmEnabled, homeFilmSwitch } from './homeFilmSwitch.mjs';

describe('homeFilmEnabled', () => {
  it.each([
    [{ FINORA_HOME_FILM: 'true' }, true],
    [{ FINORA_HOME_FILM: 'TRUE' }, false],
    [{ FINORA_HOME_FILM: '1' }, false],
    [{}, false],
    [{ CF_PAGES: '1', CF_PAGES_BRANCH: 'feature/home-film-plain' }, true],
    [{ CF_PAGES: '1', CF_PAGES_BRANCH: 'home-film' }, true],
    [{ CF_PAGES: '1', CF_PAGES_BRANCH: 'main' }, false],
    [{ CF_PAGES: '1', CF_PAGES_BRANCH: 'feature/home-filmography' }, false],
    [{ CF_PAGES_BRANCH: 'feature/home-film-plain' }, false],
    [{ CF_PAGES: '1', CF_PAGES_BRANCH: 'feature/home-film-plain', FINORA_HOME_FILM: 'false' }, false],
  ] as [Record<string, string>, boolean][])('%j gives %s', (env, expected) => {
    expect(homeFilmEnabled(env)).toBe(expected);
  });
});

describe('homeFilmSwitch', () => {
  type ResolveId = (
    this: { resolve: () => Promise<{ id: string } | null> },
    source: string,
    importer: string,
    options: object,
  ) => Promise<string | null>;
  const resolved = (id: string | null) => ({ resolve: async () => (id ? { id } : null) });
  const hook = (enabled: boolean) => homeFilmSwitch(enabled).resolveId as ResolveId | undefined;

  it('redirects the two home modules to the new page when on', async () => {
    for (const name of ['homePage.ts', 'homePrerender.ts']) {
      const out = await hook(true)!.call(resolved(`/r/frontend/src/pages/${name}`), './x', '/r/a.ts', {});
      expect(out).toMatch(/\/src\/pages\/HomeFilm\.tsx$/);
    }
  });

  it('leaves every other module alone', async () => {
    expect(await hook(true)!.call(resolved('/r/frontend/src/pages/Landing.tsx'), './x', '/r/a.ts', {})).toBeNull();
    expect(await hook(true)!.call(resolved(null), './missing', '/r/a.ts', {})).toBeNull();
  });

  it('does nothing when off', () => {
    expect(hook(false)).toBeUndefined();
  });
});
