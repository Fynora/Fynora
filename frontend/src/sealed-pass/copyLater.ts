/**
 * Copies text that is still being fetched. Safari only lets a page copy as part of the tap itself, so
 * where the browser takes a promise the copy starts at once and the text follows. False means the
 * browser would not copy; the caller then shows the text. Rejects only if the text itself did.
 */
export async function copyLater(text: Promise<string>): Promise<boolean> {
  if (typeof ClipboardItem !== 'undefined' && typeof navigator.clipboard?.write === 'function') {
    try {
      const blob = text.then((t) => new Blob([t], { type: 'text/plain' }));
      // A failed fetch is reported by the caller's own promise, not twice.
      blob.catch(() => {});
      await navigator.clipboard.write([new ClipboardItem({ 'text/plain': blob })]);
      return true;
    } catch {
      // Not supported here, or the text could not be fetched: the lines below tell which.
    }
  }
  const ready = await text;
  try {
    await navigator.clipboard.writeText(ready);
    return true;
  } catch {
    return false;
  }
}
