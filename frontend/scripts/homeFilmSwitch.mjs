// The build-time switch for the new home page (docs/superpowers/plans/
// 2026-12-22-home-page-statement-film.md). While the new page is being built, today's page keeps
// shipping: the app and the prerender both import the home page through two small modules
// (src/pages/homePage.ts and src/pages/homePrerender.ts), and when the switch is on this plugin
// resolves both of them to the new page instead. Nothing in app code reads the switch, so a build
// with it off contains no file and no sentence of the new page.
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Branches of this work are named feature/home-film-<step>, so their previews show the new page. */
export const HOME_FILM_BRANCH = /(^|\/)home-film(-|$)/;

const frontendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NEW_PAGE = path.join(frontendRoot, 'src/pages/HomeFilm.tsx');
const REDIRECTED = ['/src/pages/homePage.ts', '/src/pages/homePrerender.ts'];

/**
 * On when the build variable FINORA_HOME_FILM is exactly "true", or on a Cloudflare Pages build of
 * a branch of this work. FINORA_HOME_FILM=false turns such a preview back off. `main` never matches.
 *
 * @param {Record<string, string | undefined>} env
 * @returns {boolean}
 */
export function homeFilmEnabled(env) {
  if (env.FINORA_HOME_FILM === 'false') return false;
  if (env.FINORA_HOME_FILM === 'true') return true;
  return env.CF_PAGES === '1' && HOME_FILM_BRANCH.test(env.CF_PAGES_BRANCH ?? '');
}

/**
 * Matches on the resolved file, not on how an importer spells the path, so the redirect cannot be
 * missed by a differently written import.
 *
 * @param {boolean} enabled
 * @returns {import('vite').Plugin}
 */
export function homeFilmSwitch(enabled) {
  if (!enabled) return { name: 'fynora-home-film-switch' };
  return {
    name: 'fynora-home-film-switch',
    enforce: 'pre',
    async resolveId(source, importer, options) {
      const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
      if (!resolved) return null;
      const id = resolved.id.split('?')[0].replaceAll('\\', '/');
      return REDIRECTED.some((end) => id.endsWith(end)) ? NEW_PAGE : null;
    },
  };
}
