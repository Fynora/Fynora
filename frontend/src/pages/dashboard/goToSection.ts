/** Scrolls to a section of the page and puts the keyboard there, so the next Tab is inside it. */
export function goToSection(id: string) {
  const section = document.getElementById(id);
  if (!section) return;
  const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  section.focus({ preventScroll: true });
  section.scrollIntoView?.({ behavior: still ? 'auto' : 'smooth', block: 'start' });
}
