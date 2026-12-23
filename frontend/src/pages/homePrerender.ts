// What scripts/ssr-entry.tsx prerenders for "/". The build switch (scripts/homeFilmSwitch.mjs)
// resolves this module to the new page when it is on; otherwise it is today's crawler fallback.
export { HomeCrawlerFallback as default } from './HomeCrawlerFallback';
