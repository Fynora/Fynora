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
