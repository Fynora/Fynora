import { hero } from './landing/landing-config';

/**
 * The new home page. Bundled only when the build switch is on (scripts/homeFilmSwitch.mjs).
 * `data-home-film` marks its root for the build checks.
 */
export default function HomeFilm() {
  return (
    <div className="marketing home-film" data-home-film="">
      <main id="main-content">
        <h1>
          {hero.headline} {hero.headlineAccent}
        </h1>
      </main>
    </div>
  );
}
