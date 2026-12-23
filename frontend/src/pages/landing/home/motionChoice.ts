/**
 * Whether the visitor has switched the page's movement off.
 *
 * The choice lasts for the visit. It is kept in this one variable: it holds while the visitor
 * moves about inside the app (to sign in and back, say) and is gone when the page is reloaded or
 * closed. Nothing is written to the browser's storage and no cookie is set, so there is nothing
 * for a privacy page to declare.
 */
let off = false;

const listeners = new Set<() => void>();

export function motionOff(): boolean {
  return off;
}

export function setMotionOff(next: boolean): void {
  if (next === off) return;
  off = next;
  for (const listener of [...listeners]) {
    try {
      listener();
    } catch {
      // One listener failing must not keep the choice from the others.
    }
  }
}

/** Calls `cb` after every change of the choice. Returns the way to stop listening. */
export function onMotionChoice(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}
