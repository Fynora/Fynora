/**
 * A ref callback that scrolls the element a link named into view when it first appears: the row
 * an alert email or another page pointed at. Each element is scrolled once, so a later re-render
 * (a refetch, a mutation) does not pull the page back while the admin is reading elsewhere.
 */
const scrolled = new WeakSet<Element>();

export function scrollIntoViewOnce(element: Element | null): void {
  if (!element || scrolled.has(element)) return;
  scrolled.add(element);
  // jsdom has no scrollIntoView; a browser without smooth scrolling still honours block.
  element.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
}
