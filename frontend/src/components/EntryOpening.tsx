import { useEffect, useRef, useState } from 'react';
import { letterPath, onEntry, squarePath, throughScale, type Entry, type Place } from '../lib/entryOpening';
import './entry-opening.css';

/** Longer than either version takes. Nothing may leave the cover over the app. */
const GIVE_UP_MS = 5_000;
/** Past the edge of any window, so the cover reaches the bottom however tall the window gets. */
const FAR = 20_000;

const clamp = (t: number) => Math.max(0, Math.min(1, t));
const easeOut = (t: number) => 1 - (1 - t) ** 3;
const easeInOut = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2);

/**
 * The way into Fynora after a number is verified: the six boxes turn green and close into the
 * Fynora mark, the F is cut out of it, and the view passes through the F into the app.
 *
 * It sits beside the routes, not in a page, because it starts on one page and ends on another. It
 * covers the page, opens the app underneath, and then the cover gets an F-shaped hole that grows past
 * the window. The app itself is never touched. A click skips it, and so does a key once the page is
 * covered, or anything that would make it wrong (the tab hidden, the window made wider or narrower)
 * or stuck. lib/entryOpening.ts starts it.
 */
export function EntryOpening() {
  const [entry, setEntry] = useState<Entry | null>(null);
  useEffect(() => onEntry(setEntry), []);
  return entry && <Opening entry={entry} onDone={() => setEntry(null)} />;
}

function Opening({ entry, onDone }: { entry: Entry; onDone: () => void }) {
  const root = useRef<HTMLDivElement>(null);
  const gone = useRef(false);

  useEffect(() => {
    const stage = root.current!;
    const [glass, cover, square] = ['glass', 'cover', 'square'].map((name) => stage.querySelector<HTMLElement>(`[data-part=${name}]`)!);
    const boxes = [...stage.querySelectorAll<HTMLElement>('i')];
    const words = stage.querySelector<HTMLElement>('[data-part=words]')!;
    let live = true;

    function openApp() {
      if (gone.current) return;
      gone.current = true;
      entry.go();
    }
    function finish() {
      if (!live) return;
      live = false;
      openApp();
      onDone();
    }
    function onKey(e: KeyboardEvent) {
      if (['Shift', 'Control', 'Alt', 'Meta'].includes(e.key) || e.metaKey || e.ctrlKey || e.altKey) return;
      // The page underneath must not act on a key meant for this.
      e.preventDefault();
      e.stopPropagation();
      // Enter pressed out of habit after the last digit, or a key still held, is not asking to skip.
      if (gone.current && !e.repeat) finish();
    }
    // Only the width: a phone's keyboard closing, or its address bar moving, changes the height.
    const startWidth = window.innerWidth;
    const onResize = () => { if (window.innerWidth !== startWidth) finish(); };
    const onHidden = () => { if (document.hidden) finish(); };

    const wait = (ms: number) => new Promise<void>((done) => { setTimeout(done, ms); });
    const move = (el: HTMLElement, frames: Keyframe[], duration: number, more: KeyframeAnimationOptions = {}) => {
      el.animate(frames, { duration, fill: 'both', easing: 'cubic-bezier(.3,.7,.2,1)', ...more });
    };
    const draw = (duration: number, frame: (t: number) => void) => new Promise<void>((done) => {
      const start = performance.now();
      const step = (now: number) => {
        if (!live) return done();
        const t = clamp((now - start) / duration);
        frame(t);
        if (t < 1) requestAnimationFrame(step);
        else done();
      };
      requestAnimationFrame(step);
    });

    async function run() {
      const { short } = entry;
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        for (const box of boxes) box.style.visibility = 'hidden';
        cover.style.opacity = '1';
        openApp();
        await wait(80);
        if (live) move(stage, [{ opacity: 1 }, { opacity: 0 }], 250);
        await wait(250);
        return;
      }

      const width = startWidth;
      const height = window.innerHeight;
      const scale = width >= 640 ? 1.3 : 1.08;
      const middle = { x: width / 2, y: height * 0.43 };
      // The mark is centred on its square, and placed by the F's upright, a little left of that.
      const mark: Place = { scale, x: middle.x - 11.5 * scale, y: middle.y };
      words.style.top = `${middle.y + 50 * scale + 26}px`;

      // 1. Each digit is accepted.
      for (const box of boxes) {
        box.dataset.ok = '';
        move(box, [{ transform: 'none' }, { transform: 'translateY(-6px)' }, { transform: 'none' }], 220);
        await wait(short ? 18 : 40);
        if (!live) return;
      }
      await wait(short ? 90 : 140);
      if (!live) return;

      // 2. The page goes and the boxes close into one square.
      move(cover, [{ opacity: 0 }, { opacity: 1 }], 260, { easing: 'linear' });
      const ink = getComputedStyle(square).backgroundColor;
      const side = 92 * scale;
      const closing = short ? 300 : 420;
      boxes.forEach((box, n) => {
        const { left, top, width: w, height: h } = entry.boxes[n];
        const filled = { background: ink, borderColor: ink, color: 'transparent' };
        move(box, [
          { transform: 'none' },
          { ...filled, offset: 0.4 },
          {
            ...filled,
            transform: `translate(${middle.x - left - w / 2}px, ${middle.y - top - h / 2}px) scale(${side / w}, ${side / h})`,
            borderRadius: `${(22 * scale * w) / side}px / ${(22 * scale * h) / side}px`,
          },
        ], closing, { easing: 'cubic-bezier(.5,0,.2,1)', delay: short ? 0 : Math.abs(n - 2.5) * 18 });
      });
      await wait(270);
      if (!live) return;
      // Covered: the app loads behind the rest of this.
      openApp();
      await wait(short ? 40 : 210);
      if (!live) return;

      // 3. The F is cut out of the square. The page's colour shows through it, as in the mark.
      const cut = (place: Place, strokes: [number, number, number] = [1, 1, 1]) => {
        const letter = letterPath(place, ...strokes);
        square.style.clipPath = `path(evenodd, "${squarePath(place)}${letter}")`;
        cover.style.clipPath = `path(evenodd, "M0 0H${FAR}V${FAR}H0Z${letter}")`;
      };
      cut(mark, [0, 0, 0]);
      glass.style.visibility = square.style.visibility = 'visible';
      for (const box of boxes) box.style.visibility = 'hidden';
      if (!short) {
        words.style.visibility = 'visible';
        move(words, [{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }], 320, { delay: 80 });
      }
      await draw(short ? 200 : 400, (t) => cut(mark, [easeOut(clamp(t / 0.55)), easeOut(clamp((t - 0.3) / 0.5)), easeOut(clamp((t - 0.5) / 0.5))]));
      if (!short) await wait(480);
      if (!live) return;

      // 4. Through the F, into the app.
      move(words, [{ opacity: 1 }, { opacity: 0 }], 220);
      move(glass, [{ opacity: 1 }, { opacity: 0 }], short ? 240 : 320, { delay: short ? 120 : 200, easing: 'ease-in-out' });
      // The height again: see onResize.
      const fullHeight = window.innerHeight;
      const end = throughScale(width, fullHeight);
      await draw(short ? 520 : 720, (t) => {
        const q = easeInOut(t);
        cut({
          scale: scale * (end / scale) ** q,
          x: mark.x + (width / 2 - mark.x) * q,
          y: mark.y + (fullHeight / 2 - mark.y) * q,
        });
      });
    }

    const giveUp = setTimeout(finish, GIVE_UP_MS);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', onResize);
    document.addEventListener('visibilitychange', onHidden);
    stage.addEventListener('click', finish);
    // A browser without the animation calls still gets into the app.
    run().then(finish, finish);

    return () => {
      live = false;
      clearTimeout(giveUp);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', onResize);
      document.removeEventListener('visibilitychange', onHidden);
      stage.removeEventListener('click', finish);
    };
    // One entry is one playing: `entry` never changes while this is on the page, and `onDone` only
    // takes it away.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entry]);

  return (
    <div ref={root} className="entry-opening" data-testid="entry-opening" aria-hidden="true">
      <div data-part="glass" />
      <div data-part="cover" />
      <div data-part="square" />
      {entry.boxes.map(({ left, top, width, height }, n) => (
        <i key={n} className="code-box" style={{ left, top, width, height }}>{entry.digits[n]}</i>
      ))}
      <div data-part="words">
        <p>{entry.name ? `Welcome to Fynora, ${entry.name}` : 'Welcome to Fynora'}</p>
        <p>Number verified</p>
      </div>
    </div>
  );
}
