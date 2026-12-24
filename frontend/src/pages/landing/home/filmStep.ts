/**
 * Which of its four steps the film is at: Upload (0), Check, Sort or See. 0 while the page is plain.
 *
 * The page hears the step from the film and puts it here (HomeFilm.tsx); the rail reads it. It is
 * kept apart from the rest of what the page knows about the film so that only the rail is drawn
 * again when the step changes, three times in a film, and not the whole page under a visitor who
 * is scrolling.
 */
let step = 0;

const listeners = new Set<() => void>();

export function filmStep(): number {
  return step;
}

export function setFilmStep(next: number): void {
  if (next === step) return;
  step = next;
  for (const listener of [...listeners]) {
    try {
      listener();
    } catch {
      // One listener failing must not keep the step from the others.
    }
  }
}

/** Calls `cb` after every change of step. Returns the way to stop listening. */
export function onFilmStep(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}
