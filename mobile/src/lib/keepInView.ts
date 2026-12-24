/**
 * Where a form should be scrolled to so its button clears the keyboard, without pushing the field
 * being typed in off the top. `buttonBottom` and `fieldTop` are positions inside the scrolled content,
 * so the answer does not depend on where the scroll is, even in the middle of an animation. Never
 * scrolls back: `current` when the button is already in sight.
 */
export function scrollToReveal({ buttonBottom, fieldTop, viewHeight, current }: {
  buttonBottom: number;
  fieldTop: number;
  viewHeight: number;
  current: number;
}): number {
  return Math.max(current, Math.min(buttonBottom - viewHeight, fieldTop));
}
