import { alarmAt } from './filmPose';
import { SILK } from './timeline';
import { createKeeper, readColour, release, type Loom, type LoomPlan } from './webgl';

export { drawnByProcessor, readColour } from './webgl';

/**
 * The film's background: slow folds of light, drawn by the graphics card on a canvas that stands
 * fixed behind the page.
 *
 * It is one of the two kinds of element the movement code creates (the other is the dots,
 * dust.ts). It is hidden from screen readers and from the pointer, and placed by the stylesheet
 * (`.hf-silk` in home.css). It moves with the scrolling and with time, and nothing else: it turns
 * greener as the film goes on, and red for the moment the check stops at the row it cannot match.
 *
 * It is optional. Where the browser makes no canvas, `createSilk` returns null having added
 * nothing, and the film keeps the still gradient it stands on (home.css).
 */

export interface Silk {
  /**
   * Draws one frame: `u` is how far into the film the page is, in screens (it goes on counting
   * below the film); `t` is the film's own running time in ms.
   */
  frame(u: number, t: number): void;
  /** The screen changed size. */
  resize(): void;
  /**
   * Takes the canvas out of the page. Its context is kept for the next silk, or given back to
   * the browser if it can draw no more.
   */
  stop(): void;
}

/** The page's colours the silk is mixed from: `--m-graphite`, `--m-green` and `--m-red`. */
export const SILK_COLOURS = ['graphite', 'green', 'red'] as const;

/** The widest the picture is drawn, in px. It is all soft light: more would not show. */
const WIDEST = 900;
/** The mock-up's silk starts this many seconds into its movement. */
const STARTS_AT = 8;

const VERTEX = 'attribute vec2 corner;void main(){gl_Position=vec4(corner,0.,1.);}';

/**
 * No colour is typed here: the three the page declares are handed in, and every shade is one of
 * them made lighter or darker.
 */
const FRAGMENT = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform vec2 size;
uniform float time, scroll, greener, alarm;
uniform vec3 graphite, green, red;
void main() {
  vec2 p = (gl_FragCoord.xy * 2. - size) / size.y;
  p.y += scroll * .35;
  vec2 q = p * .75;
  for (float i = 1.; i < 5.; i++) {
    q.x += .55 / i * sin(i * 1.5 * q.y + time * .16 + i * 1.3 + scroll * .5);
    q.y += .42 / i * cos(i * 1.3 * q.x - time * .12 + i * .7);
  }
  float f = sin(q.x * 1.7 + q.y * 1.3);
  float fold = pow(.5 + .5 * f, 9.);
  float edge = pow(1. - abs(f), 14.);
  vec3 lit = pow(green, vec3(1.3));
  vec3 c = graphite * mix(.78, 1.46, .5 + .5 * sin(q.y * 1.2));
  c += fold * mix(graphite * 1.56, lit * .29, greener) + edge * mix(graphite * .75, lit * .26, greener) * .6;
  c = mix(c, c * .8 + pow(red, vec3(2.4)) * .16 * (.3 + fold), alarm);
  c *= .72 + .4 * smoothstep(1.7, .2, length(p * vec2(.6, .9) - vec2(.5, -.1)));
  c += (fract(sin(dot(gl_FragCoord.xy, vec2(12.98, 78.2))) * 43758.5) - .5) * .012;
  gl_FragColor = vec4(c, 1.);
}`;

/** How green the silk's light is, a number of screens into the film. */
export function greenAt(u: number): number {
  let green: number = SILK.green[0];
  SILK.greenFrom.forEach((from, i) => {
    if (u > from) green = SILK.green[i + 1];
  });
  return green;
}

const PLAN: LoomPlan = {
  className: 'hf-silk',
  alpha: false,
  vertex: VERTEX,
  fragment: FRAGMENT,
  uniforms: ['size', 'time', 'scroll', 'greener', 'alarm', ...SILK_COLOURS],
};

/** The one context the silk has, handed from silk to silk (see `createKeeper`). */
const keeper = createKeeper(PLAN);
/** The looms that already hold the silk's one triangle: a kept one is not given it twice. */
const woven = new WeakSet<Loom>();

/**
 * `colours` are the page's own, by the names in `SILK_COLOURS`, as the stylesheet declares them.
 * `lost` is called if the browser takes the context away (a graphics card that resets, a phone
 * short of memory): the silk draws nothing from then on, and is the caller's to stop.
 */
export function createSilk(host: HTMLElement, colours: Record<string, string>, lost: () => void = () => {}): Silk | null {
  const parts = SILK_COLOURS.map((name) => readColour(colours[name] ?? ''));
  if (parts.some((part) => part === null)) return null;

  const loom = keeper.take(host.ownerDocument);
  if (!loom) return null;
  const { canvas, context, program, uniforms } = loom;
  try {
    if (!woven.has(loom)) {
      // One triangle that covers the whole canvas.
      context.bindBuffer(context.ARRAY_BUFFER, context.createBuffer());
      context.bufferData(context.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), context.STATIC_DRAW);
      const corner = context.getAttribLocation(program, 'corner');
      context.enableVertexAttribArray(corner);
      context.vertexAttribPointer(corner, 2, context.FLOAT, false, 0, 0);
      woven.add(loom);
    }
    SILK_COLOURS.forEach((name, i) => {
      const [r, g, b] = parts[i]!;
      context.uniform3f(uniforms[name], r, g, b);
    });
  } catch {
    release(context);
    return null;
  }

  let stopped = false;
  let dead = false;
  /** When the last frame was, on the film's clock, and where the two eased values have got to. */
  let last = Number.NaN;
  let green = 0;
  let alarm = 0;

  const fit = (): void => {
    const view = host.ownerDocument.defaultView;
    const wide = view?.innerWidth ?? 0;
    const tall = view?.innerHeight ?? 0;
    const k = wide > WIDEST ? WIDEST / wide : 1;
    const width = Math.max(1, Math.round(wide * k));
    const height = Math.max(1, Math.round(tall * k));
    // Setting a canvas's size empties it, so it is set only when it has changed.
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    context.viewport(0, 0, width, height);
  };
  const onLost = (): void => {
    dead = true;
    lost();
  };

  canvas.addEventListener('webglcontextlost', onLost);
  fit();
  // First in the page: everything that counts the parts after the film starts further down.
  host.prepend(canvas);

  return {
    frame(u, t) {
      if (stopped || dead) return;
      const toGreen = greenAt(u);
      const toAlarm = alarmAt(u);
      if (Number.isNaN(last)) {
        green = toGreen;
        alarm = toAlarm;
      } else {
        const dt = Math.max(0, t - last);
        green += (toGreen - green) * (1 - Math.exp(-dt / SILK.greenEase));
        alarm += (toAlarm - alarm) * (1 - Math.exp(-dt / SILK.alarmEase));
      }
      last = t;
      try {
        context.uniform2f(uniforms.size, canvas.width, canvas.height);
        context.uniform1f(uniforms.time, STARTS_AT + t / 1000);
        context.uniform1f(uniforms.scroll, u * 0.5);
        context.uniform1f(uniforms.greener, green);
        context.uniform1f(uniforms.alarm, alarm);
        context.drawArrays(context.TRIANGLES, 0, 3);
      } catch (error) {
        // The caller hears of it (and gives the silk up); this context is not drawn with again,
        // by this silk or by the next.
        dead = true;
        throw error;
      }
    },

    resize() {
      if (stopped || dead) return;
      fit();
    },

    stop() {
      if (stopped) return;
      stopped = true;
      canvas.removeEventListener('webglcontextlost', onLost);
      canvas.remove();
      keeper.give(loom, dead);
    },
  };
}
