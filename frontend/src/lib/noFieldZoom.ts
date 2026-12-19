/**
 * Stops iPhones and iPads zooming the page in when a field is tapped.
 *
 * Safari zooms in on a field whose text is under 16px on the screen, and leaves the page zoomed.
 * index.css makes field text 16px on touch screens, but that is not enough: with Safari's own Page
 * Zoom below 100%, 16px text is drawn smaller and the page still jumps (seen at 85% in the iOS 27
 * simulator, 2026-12-19). Capping the scale stops it at any size.
 *
 * Only on Apple's touch devices, where pinching still zooms past the cap. On Android the cap would
 * take pinch zoom away, so index.html must never carry it.
 */
export function stopFieldZoom(): void {
  const { userAgent, maxTouchPoints } = navigator;
  // An iPad says it is a Mac; no Mac has a touch screen.
  const appleTouch = /iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1);
  const viewport = document.querySelector('meta[name="viewport"]');
  if (appleTouch && viewport) viewport.setAttribute('content', `${viewport.getAttribute('content')}, maximum-scale=1`);
}
