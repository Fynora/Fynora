import { alarmAt } from './filmPose';
import { SILK } from './timeline';

/**
 * The film's background: slow folds of light, drawn by the graphics card on a canvas that stands
 * fixed behind the page.
 *
 * It is the one kind of element the movement code creates. It is hidden from screen readers and
 * from the pointer, and placed by the stylesheet (`.hf-silk` in home.css). It moves with the
 * scrolling and with time, and nothing else: it turns greener as the film goes on, and red for
 * the moment the check stops at the row it cannot match.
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

/** A six-digit colour as three parts from 0 to 1, or null for anything else. */
export function readColour(value: string): [number, number, number] | null {
  const hex = /^#([0-9a-f]{6})$/i.exec(value.trim())?.[1];
  if (!hex) return null;
  return [0, 2, 4].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255) as [number, number, number];
}

/** How green the silk's light is, a number of screens into the film. */
export function greenAt(u: number): number {
  let green: number = SILK.green[0];
  SILK.greenFrom.forEach((from, i) => {
    if (u > from) green = SILK.green[i + 1];
  });
  return green;
}

/**
 * Whether what the browser says draws its WebGL is the processor and not a graphics card: the
 * software drawers browsers fall back to, by the names they give themselves.
 */
export function drawnByProcessor(renderer: string): boolean {
  return /swiftshader|llvmpipe|softpipe|software|basic render/i.test(renderer);
}

/** What the browser says draws this context: its fuller answer where it gives one, and its plain one. */
function rendererOf(gl: WebGLRenderingContext): string {
  try {
    const more = gl.getExtension('WEBGL_debug_renderer_info');
    const full: unknown = more ? gl.getParameter(more.UNMASKED_RENDERER_WEBGL) : null;
    const plain: unknown = gl.getParameter(gl.RENDERER);
    return `${typeof full === 'string' ? full : ''} ${typeof plain === 'string' ? plain : ''}`;
  } catch {
    // A browser that will not say is taken to have a graphics card: the late-frame count is
    // still there to take the canvas away.
    return '';
  }
}

function release(gl: WebGLRenderingContext): void {
  try {
    // A context that is already lost cannot be lost again: the browser calls that an error.
    if (!gl.isContextLost()) gl.getExtension('WEBGL_lose_context')?.loseContext();
  } catch {
    // The browser takes it back by itself once nothing holds the canvas.
  }
}

/** What is built once and drawn with: a canvas, its context, and where the shader's values go. */
interface Loom {
  canvas: HTMLCanvasElement;
  context: WebGLRenderingContext;
  uniforms: Record<string, WebGLUniformLocation | null>;
}

/**
 * The loom of the silk that was stopped last, out of the page and waiting for the next one.
 *
 * A browser hands out only so many contexts at a time, and counts one that was given back until
 * it has cleared it away in its own time. A visitor who switches the film off and on gets a silk
 * each time: with a context each, WebKit complained at the seventeenth and took the oldest away
 * (measured over twenty switches). So there is one context for as long as the page's code lives,
 * and it is handed from silk to silk. While it waits its canvas is one pixel, so it holds no
 * picture.
 */
let spare: Loom | null = null;

/** Builds the canvas, its context and the picture's program; null where the browser has none. */
function build(doc: Document): Loom | null {
  let canvas: HTMLCanvasElement;
  let gl: WebGLRenderingContext | null;
  try {
    canvas = doc.createElement('canvas');
    // `failIfMajorPerformanceCaveat`: a browser with no graphics card to draw with would draw the
    // picture with the processor, every frame, and that takes the film's own frames from it. It
    // is asked to answer with no context instead, and the page keeps its still gradient.
    gl = canvas.getContext('webgl', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: 'low-power',
      failIfMajorPerformanceCaveat: true,
    });
  } catch {
    return null;
  }
  if (!gl) return null;
  if (gl.isContextLost()) return null;
  const context = gl;
  // Asked to refuse, some browsers hand a processor-drawn context out all the same.
  if (drawnByProcessor(rendererOf(context))) {
    release(context);
    return null;
  }

  const shader = (kind: number, source: string): WebGLShader | null => {
    const made = context.createShader(kind);
    if (!made) return null;
    context.shaderSource(made, source);
    context.compileShader(made);
    return context.getShaderParameter(made, context.COMPILE_STATUS) ? made : null;
  };
  const uniforms: Record<string, WebGLUniformLocation | null> = {};
  try {
    const vertex = shader(context.VERTEX_SHADER, VERTEX);
    const fragment = shader(context.FRAGMENT_SHADER, FRAGMENT);
    const program = context.createProgram();
    if (!vertex || !fragment || !program) throw new Error('home film: the silk could not be compiled');
    context.attachShader(program, vertex);
    context.attachShader(program, fragment);
    context.linkProgram(program);
    if (!context.getProgramParameter(program, context.LINK_STATUS)) throw new Error('home film: the silk could not be linked');
    context.useProgram(program);
    // One triangle that covers the whole canvas.
    context.bindBuffer(context.ARRAY_BUFFER, context.createBuffer());
    context.bufferData(context.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), context.STATIC_DRAW);
    const corner = context.getAttribLocation(program, 'corner');
    context.enableVertexAttribArray(corner);
    context.vertexAttribPointer(corner, 2, context.FLOAT, false, 0, 0);
    for (const name of ['size', 'time', 'scroll', 'greener', 'alarm', ...SILK_COLOURS]) uniforms[name] = context.getUniformLocation(program, name);
  } catch {
    // A graphics card that cannot build the picture is a browser without one.
    release(context);
    return null;
  }
  canvas.className = 'hf-silk';
  canvas.setAttribute('aria-hidden', 'true');
  return { canvas, context, uniforms };
}

/** The loom that was kept, if it can still draw in this page; else a new one. */
function loomFor(doc: Document): Loom | null {
  const kept = spare;
  spare = null;
  if (kept) {
    let usable = false;
    try {
      usable = kept.canvas.ownerDocument === doc && !kept.context.isContextLost();
    } catch {
      // Not usable.
    }
    if (usable) return kept;
    release(kept.context);
  }
  return build(doc);
}

/**
 * `colours` are the page's own, by the names in `SILK_COLOURS`, as the stylesheet declares them.
 * `lost` is called if the browser takes the context away (a graphics card that resets, a phone
 * short of memory): the silk draws nothing from then on, and is the caller's to stop.
 */
export function createSilk(host: HTMLElement, colours: Record<string, string>, lost: () => void = () => {}): Silk | null {
  const parts = SILK_COLOURS.map((name) => readColour(colours[name] ?? ''));
  if (parts.some((part) => part === null)) return null;

  const loom = loomFor(host.ownerDocument);
  if (!loom) return null;
  const { canvas, context, uniforms } = loom;
  try {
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
      let keep = false;
      try {
        keep = !dead && !context.isContextLost();
      } catch {
        // Not kept.
      }
      if (!keep) {
        release(context);
        return;
      }
      try {
        // No picture is held while it waits.
        canvas.width = 1;
        canvas.height = 1;
      } catch {
        // It waits at the size it had.
      }
      spare = loom;
    },
  };
}
