import { useSyncExternalStore } from 'react';
import { filmStep, onFilmStep } from './filmStep';
import { homeCopy } from './homeCopy';
import type { MotionState } from './motion';

/**
 * The switch that turns all of the page's movement off or on.
 *
 * It says what is true now ("Motion on" or "Motion off") and is announced as a switch named
 * "Motion". Movement counts as on unless the visitor switched it off: a visitor who opened the
 * page part-way down has the plain page for now, but has switched nothing off.
 *
 * It is not drawn at all where the film cannot run (the device asks for less movement, the film
 * does not fit the screen, the browser lacks something): the page is plain there and stays plain,
 * and a switch that changes nothing is worse than none.
 *
 * The background moves by itself for longer than five seconds, so this is also the "pause" that
 * accessibility rule 2.2.2 asks for.
 */
export function MotionSwitch({ state, onChange }: { state: MotionState; onChange: (off: boolean) => void }) {
  if (!state.canRun) return null;
  const on = state.reason !== 'motion-off';
  return (
    <button type="button" role="switch" className="hf-motion" aria-checked={on} aria-label={homeCopy.motion.name} onClick={() => onChange(on)}>
      <i aria-hidden="true" />
      {on ? homeCopy.motion.on : homeCopy.motion.off}
    </button>
  );
}

/** On the server, and before the film has said anything, the film is at its first step. */
const firstStep = () => 0;

/**
 * The rail: the film's four steps by name, how far each has run, and a press to go to one.
 *
 * The page draws it only while the film is on, in the foot row, and the stylesheet shows it only
 * beside the words on a wide screen: a short wide screen keeps the counters and has no room for
 * it, and one column has neither. Where it is not shown it is not there for a keyboard or a
 * screen reader either, which have the page's own order to go by.
 *
 * Three things, and three owners. Which step is the current one is this component's, read from
 * filmStep. How far each step has run is drawn by the stylesheet from numbers the film writes on
 * the foot row (motion/film.ts): the empty element in each button is that mark. And where a press
 * goes is the film's to say, so the press is taken by the page, which holds the film
 * (HomeFilm.tsx); a button here does nothing by itself.
 */
export function StepRail() {
  const at = useSyncExternalStore(onFilmStep, filmStep, firstStep);
  return (
    // The role is said outright: a list drawn without its numbers is not read out as a list by
    // every screen reader.
    <ol className="hf-rail" role="list" aria-label={homeCopy.names.rail}>
      {homeCopy.steps.map((name, i) => (
        <li key={name}>
          <button type="button" data-rail={i} aria-current={at === i ? 'step' : undefined}>
            {name}
            <i aria-hidden="true" />
          </button>
        </li>
      ))}
    </ol>
  );
}

/**
 * Takes the visitor past a pinned part of the page, to the top of the section with the id `to`.
 *
 * The page draws it only while the film is on: on the plain page nothing is pinned and there is
 * nothing to skip. It is the last control of its part, so after a press the next Tab is already in
 * the section it went to.
 *
 * The button is the touch area; the inner element is the outline drawn inside it (home.css).
 */
export function SkipButton({ to }: { to: string }) {
  const skip = () => {
    const target = document.getElementById(to);
    if (!target) return;
    window.scrollTo({ top: target.getBoundingClientRect().top + window.scrollY });
  };
  return (
    <button type="button" className="hf-skip-part" aria-label={homeCopy.skip.name} onClick={skip}>
      <span>{homeCopy.skip.label}</span>
    </button>
  );
}
