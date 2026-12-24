/**
 * What the film's two canvases (silk.ts, dust.ts) share: how a canvas and its WebGL context are
 * asked for, when the browser's answer is refused, and how a context is given back.
 *
 * Each canvas keeps its own context and hands it from one use to the next (see `Keeper`): a
 * browser hands out only so many at a time.
 */

/** A six-digit colour as three parts from 0 to 1, or null for anything else. */
export function readColour(value: string): [number, number, number] | null {
  const hex = /^#([0-9a-f]{6})$/i.exec(value.trim())?.[1];
  if (!hex) return null;
  return [0, 2, 4].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255) as [number, number, number];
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

/** Gives a context back to the browser. */
export function release(gl: WebGLRenderingContext): void {
  try {
    // A context that is already lost cannot be lost again: the browser calls that an error.
    if (!gl.isContextLost()) gl.getExtension('WEBGL_lose_context')?.loseContext();
  } catch {
    // The browser takes it back by itself once nothing holds the canvas.
  }
}

/** What is built once and drawn with: a canvas, its context, its program, and where the shader's values go. */
export interface Loom {
  canvas: HTMLCanvasElement;
  context: WebGLRenderingContext;
  program: WebGLProgram;
  uniforms: Record<string, WebGLUniformLocation | null>;
}

export interface LoomPlan {
  /** The class the stylesheet places the canvas by. */
  className: string;
  /** Whether the page shows through where nothing is drawn. */
  alpha: boolean;
  vertex: string;
  fragment: string;
  /** The names of the shader's values. */
  uniforms: readonly string[];
}

/**
 * Builds a canvas, its context and the picture's program, and makes that program the one in use.
 * Null where the browser has no WebGL, would draw it with the processor, or cannot build the
 * program: nothing is left behind then.
 */
export function buildLoom(doc: Document, plan: LoomPlan): Loom | null {
  let canvas: HTMLCanvasElement;
  let gl: WebGLRenderingContext | null;
  try {
    canvas = doc.createElement('canvas');
    // `failIfMajorPerformanceCaveat`: a browser with no graphics card to draw with would draw the
    // picture with the processor, every frame, and that takes the film's own frames from it. It
    // is asked to answer with no context instead, and the page goes without the canvas.
    gl = canvas.getContext('webgl', {
      alpha: plan.alpha,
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
  try {
    const vertex = shader(context.VERTEX_SHADER, plan.vertex);
    const fragment = shader(context.FRAGMENT_SHADER, plan.fragment);
    const program = context.createProgram();
    if (!vertex || !fragment || !program) throw new Error('home film: a canvas could not be compiled');
    context.attachShader(program, vertex);
    context.attachShader(program, fragment);
    context.linkProgram(program);
    if (!context.getProgramParameter(program, context.LINK_STATUS)) throw new Error('home film: a canvas could not be linked');
    context.useProgram(program);
    const uniforms: Record<string, WebGLUniformLocation | null> = {};
    for (const name of plan.uniforms) uniforms[name] = context.getUniformLocation(program, name);
    canvas.className = plan.className;
    canvas.setAttribute('aria-hidden', 'true');
    return { canvas, context, program, uniforms };
  } catch {
    // A graphics card that cannot build the picture is a browser without one.
    release(context);
    return null;
  }
}

/**
 * Keeps the loom of the canvas that was stopped last, out of the page and waiting for the next
 * one of its kind.
 *
 * A browser hands out only so many contexts at a time, and counts one that was given back until
 * it has cleared it away in its own time. A visitor who switches the film off and on gets a
 * canvas each time: with a context each, WebKit complained at the seventeenth and took the oldest
 * away (measured over twenty switches). So each kind of canvas has one context for as long as the
 * page's code lives, handed from use to use. While it waits its canvas is one pixel, so it holds
 * no picture.
 */
export interface Keeper {
  /** The loom that was kept, if it can still draw in this page; else a new one. */
  take(doc: Document): Loom | null;
  /**
   * Called with a loom whose canvas is out of the page: kept for the next use while it can still
   * draw (`dead` says it cannot), given back to the browser otherwise.
   */
  give(loom: Loom, dead: boolean): void;
}

export function createKeeper(plan: LoomPlan): Keeper {
  let spare: Loom | null = null;
  return {
    take(doc) {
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
      return buildLoom(doc, plan);
    },
    give(loom, dead) {
      let keep = false;
      try {
        keep = !dead && !loom.context.isContextLost();
      } catch {
        // Not kept.
      }
      if (!keep) {
        release(loom.context);
        return;
      }
      try {
        // No picture is held while it waits.
        loom.canvas.width = 1;
        loom.canvas.height = 1;
      } catch {
        // It waits at the size it had.
      }
      // Two canvases of one kind are never on the page at once, but if two were, the one kept
      // before this is not left holding a context nobody will ask for.
      if (spare && spare !== loom) release(spare.context);
      spare = loom;
    },
  };
}
