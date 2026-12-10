/** A QR as RGBA pixels: each module a whole `scale`-pixel square, pure black or white, inside a
 *  `quiet`-module white border (four is the QR standard's minimum). Drawn as pixels, not shapes,
 *  so a canvas never smooths a module's edge into grey that a scanner reads wrongly. */
export function qrPixels(modules: boolean[][], scale: number, quiet = 4): { data: Uint8ClampedArray; size: number } {
  const n = modules.length;
  const size = (n + quiet * 2) * scale;
  const data = new Uint8ClampedArray(size * size * 4).fill(255);
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (!modules[r][c]) continue;
      for (let y = (r + quiet) * scale; y < (r + quiet + 1) * scale; y++) {
        const row = y * size;
        for (let x = (c + quiet) * scale; x < (c + quiet + 1) * scale; x++) {
          const i = (row + x) * 4;
          data[i] = 0; data[i + 1] = 0; data[i + 2] = 0;
        }
      }
    }
  }
  return { data, size };
}
