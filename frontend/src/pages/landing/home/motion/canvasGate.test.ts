import { afterEach, describe, expect, it, vi } from 'vitest';
import { BAR_PARTS, PART_OF_ROW, SAMPLE_ROWS, TOTALS } from '../sampleMonth';
import { canvasAllowed, createFrameWatch, SLOW } from './canvasGate';
import { createDust, dotCount, DUST_COLOURS, DUST_PARTS, dustHomes, dustRects, dustValues, inRupeeSign, rupeeSigns } from './dust';
import { alarmAt, BEAM_ABOVE, filmPose, type FilmLayout } from './filmPose';
import { createSilk, drawnByProcessor, greenAt, readColour, SILK_COLOURS } from './silk';
import { CHECK, DUST, FILM, SILK } from './timeline';

/** The page's own colours, as `index.css` declares them. */
const COLOURS = { graphite: '#111317', green: '#3DA870', red: '#F87171' };

/**
 * A WebGL context that draws nothing and remembers what it was asked. Only what the silk and the
 * dots use.
 */
function fakeGl(options: { compiles?: boolean; links?: boolean; lost?: boolean; renderer?: string; unmasked?: string | null } = {}) {
  const loseContext = vi.fn();
  /** What the browser says draws the picture: the plain answer, and the fuller one some give. */
  const RENDERER = 0x1f01;
  const UNMASKED = 0x9246;
  const names = new Map<number, string | undefined>([
    [RENDERER, options.renderer ?? 'WebKit WebGL'],
    [UNMASKED, options.unmasked ?? undefined],
  ]);
  const sources: string[] = [];
  const uniforms = new Map<string, number[]>();
  /** Every list of numbers handed to the graphics card, newest last. */
  const buffers: Float32Array[] = [];
  const many = (name: string, values: ArrayLike<number>) => void uniforms.set(name, Array.from(values));
  const gl = {
    VERTEX_SHADER: 1,
    FRAGMENT_SHADER: 2,
    COMPILE_STATUS: 3,
    LINK_STATUS: 4,
    ARRAY_BUFFER: 5,
    STATIC_DRAW: 6,
    FLOAT: 7,
    TRIANGLES: 8,
    POINTS: 9,
    BLEND: 10,
    ONE: 11,
    COLOR_BUFFER_BIT: 12,
    enable: vi.fn(),
    blendFunc: vi.fn(),
    clearColor: vi.fn(),
    clear: vi.fn(),
    deleteBuffer: vi.fn(),
    uniform4f: (name: string, x: number, y: number, z: number, w: number) => void uniforms.set(name, [x, y, z, w]),
    uniform1fv: many,
    uniform3fv: many,
    uniform4fv: many,
    isContextLost: () => options.lost === true,
    createShader: (kind: number) => ({ kind }),
    shaderSource: (_shader: unknown, source: string) => void sources.push(source),
    compileShader: vi.fn(),
    getShaderParameter: () => options.compiles !== false,
    createProgram: () => ({}),
    attachShader: vi.fn(),
    linkProgram: vi.fn(),
    getProgramParameter: () => options.links !== false,
    useProgram: vi.fn(),
    createBuffer: () => ({}),
    bindBuffer: vi.fn(),
    bufferData: vi.fn((_target: number, data: Float32Array) => void buffers.push(data)),
    getAttribLocation: () => 0,
    enableVertexAttribArray: vi.fn(),
    vertexAttribPointer: vi.fn(),
    getUniformLocation: (_program: unknown, name: string) => name,
    uniform1f: (name: string, x: number) => void uniforms.set(name, [x]),
    uniform2f: (name: string, x: number, y: number) => void uniforms.set(name, [x, y]),
    uniform3f: (name: string, x: number, y: number, z: number) => void uniforms.set(name, [x, y, z]),
    viewport: vi.fn(),
    drawArrays: vi.fn(),
    RENDERER,
    getParameter: (name: number) => names.get(name) ?? null,
    getExtension: (name: string) => {
      if (name === 'WEBGL_lose_context') return { loseContext };
      if (name === 'WEBGL_debug_renderer_info' && typeof options.unmasked === 'string') return { UNMASKED_RENDERER_WEBGL: UNMASKED };
      return null;
    },
  };
  made.push(options);
  return { gl, loseContext, sources, uniforms, buffers, options };
}

/** Every context a test made, so that none of them is kept for the next test's silk. */
const made: { lost?: boolean }[] = [];

/** Makes every canvas of the test hand out this context. */
function withGl(fake: ReturnType<typeof fakeGl>) {
  return vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(fake.gl as unknown as RenderingContext);
}

function host(): HTMLElement {
  const el = document.createElement('div');
  el.innerHTML = '<a href="#main">Skip</a><main></main>';
  document.body.append(el);
  return el;
}

afterEach(() => {
  document.body.innerHTML = '';
  vi.restoreAllMocks();
  // A silk keeps the context of the one stopped before it, and a lost context is not kept.
  for (const options of made.splice(0)) options.lost = true;
});

describe('canvasAllowed', () => {
  const good = { film: true, webgl: true, slowFrames: 0, contextLost: false };

  it('allows a canvas with the film on, WebGL there, frames on time and the context alive', () => {
    expect(canvasAllowed(good)).toBe(true);
  });

  it.each([
    ['the film is off', { film: false }],
    ['there is no WebGL', { webgl: false }],
    ['too many frames were late', { slowFrames: SLOW.most }],
    ['the context was lost', { contextLost: true }],
  ])('allows none when %s, with everything else right', (_why, bad) => {
    expect(canvasAllowed({ ...good, ...bad })).toBe(false);
  });

  it('allows one up to the last late frame short of the limit: 29 of the last 120', () => {
    expect(SLOW).toEqual({ over: 50, frames: 120, most: 30 });
    expect(canvasAllowed({ ...good, slowFrames: 29 })).toBe(true);
    expect(canvasAllowed({ ...good, slowFrames: 30 })).toBe(false);
    expect(canvasAllowed({ ...good, slowFrames: 31 })).toBe(false);
  });
});

describe('the frame watch', () => {
  it('counts the frames that took over 50ms', () => {
    const watch = createFrameWatch();
    expect(watch.add(16)).toBe(0);
    expect(watch.add(51)).toBe(1);
    expect(watch.add(200)).toBe(2);
    expect(watch.add(16)).toBe(2);
  });

  it('does not count a frame of exactly 50ms, or one with no length', () => {
    const watch = createFrameWatch();
    expect(watch.add(50)).toBe(0);
    expect(watch.add(0)).toBe(0);
    expect(watch.add(Number.NaN)).toBe(0);
    expect(watch.add(50.01)).toBe(1);
  });

  it('forgets a late frame once 120 frames have followed it', () => {
    const watch = createFrameWatch();
    expect(watch.add(80)).toBe(1);
    for (let i = 0; i < 118; i += 1) watch.add(16);
    // The late frame is the oldest of the last 120.
    expect(watch.add(16)).toBe(1);
    expect(watch.add(16)).toBe(0);
  });

  it('counts thirty late frames among ninety on time', () => {
    const watch = createFrameWatch();
    let slow = 0;
    for (let i = 0; i < 120; i += 1) slow = watch.add(i % 4 === 0 ? 60 : 16);
    expect(slow).toBe(30);
  });

  it('starts afresh when it is reset', () => {
    const watch = createFrameWatch();
    for (let i = 0; i < 40; i += 1) watch.add(90);
    watch.reset();
    expect(watch.add(16)).toBe(0);
  });
});

describe('readColour', () => {
  it('reads a six-digit colour as three parts from 0 to 1, whatever the case and the spaces round it', () => {
    expect(readColour(' #111317 ')).toEqual([17 / 255, 19 / 255, 23 / 255]);
    expect(readColour('#f87171')).toEqual([248 / 255, 113 / 255, 113 / 255]);
    expect(readColour('#3DA870')).toEqual([61 / 255, 168 / 255, 112 / 255]);
  });

  it.each(['', '#fff', 'red', 'rgb(17 19 23)', '#11131', '#1113170', '#11131g', 'var(--m-paper)'])('reads nothing from %j', (value) => {
    expect(readColour(value)).toBeNull();
  });
});

describe('greenAt', () => {
  it('turns the silk greener at the sort step, and again as the money is counted', () => {
    expect(SILK.greenFrom).toEqual([2.2, 3.3]);
    expect(SILK.green).toEqual([0.25, 0.5, 0.9]);
    expect(greenAt(0)).toBe(0.25);
    expect(greenAt(2.2)).toBe(0.25);
    expect(greenAt(2.21)).toBe(0.5);
    expect(greenAt(3.3)).toBe(0.5);
    expect(greenAt(3.31)).toBe(0.9);
    expect(greenAt(9)).toBe(0.9);
    expect(greenAt(-1)).toBe(0.25);
  });
});

describe('alarmAt', () => {
  const at = (s: number) => FILM.check[0] + s * (FILM.check[1] - FILM.check[0]);

  it('is nothing outside the held row, and whole in the middle of it', () => {
    expect(alarmAt(0)).toBe(0);
    // At the two ends the sum is within a rounding of nothing.
    expect(alarmAt(at(CHECK.heldFrom))).toBeCloseTo(0, 9);
    expect(alarmAt(at(CHECK.heldTo))).toBeCloseTo(0, 9);
    expect(alarmAt(at(CHECK.heldFrom) - 0.01)).toBe(0);
    expect(alarmAt(at(CHECK.heldTo) + 0.01)).toBe(0);
    expect(alarmAt(at((CHECK.heldFrom + CHECK.heldTo) / 2))).toBeCloseTo(1, 6);
    expect(alarmAt(FILM.end)).toBe(0);
    expect(alarmAt(-3)).toBe(0);
  });
});

describe('createSilk in a browser without WebGL', () => {
  it('returns nothing and adds no element', () => {
    // jsdom has no WebGL: its canvas hands out no context.
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const el = host();
    const before = el.innerHTML;
    expect(createSilk(el, COLOURS)).toBeNull();
    expect(el.innerHTML).toBe(before);
    expect(document.querySelector('canvas')).toBeNull();
  });

  it('returns nothing when asking for a context throws', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => {
      throw new Error('no graphics here');
    });
    const el = host();
    expect(createSilk(el, COLOURS)).toBeNull();
    expect(document.querySelector('canvas')).toBeNull();
  });

  it('returns nothing for a context that is already lost, and does not try to lose it again', () => {
    const fake = fakeGl({ lost: true });
    withGl(fake);
    expect(createSilk(host(), COLOURS)).toBeNull();
    expect(document.querySelector('canvas')).toBeNull();
    // The browser calls losing a lost context an error.
    expect(fake.loseContext).not.toHaveBeenCalled();
  });
});

// A picture drawn by the processor, every frame, takes the film's own frames from it. Measured
// in a browser with no graphics card: five pages at once drew frames of 77 to 117ms with the
// canvas, and of 17ms without. Such a browser is asked to refuse, and where it hands a context out
// all the same (the one measured did) it is known by what it says draws the picture.
describe('drawnByProcessor', () => {
  it.each([
    'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (LLVM 10.0.0) (0x0000C0DE)), SwiftShader driver)',
    'Google SwiftShader',
    'llvmpipe (LLVM 15.0.7, 256 bits)',
    'Mesa/X.org, llvmpipe (LLVM 17.0.6, 256 bits)',
    'softpipe',
    'Apple Software Renderer',
    'ANGLE (Microsoft, Microsoft Basic Render Driver Direct3D11 vs_5_0 ps_5_0)',
    'Software Rasterizer',
  ])('knows %s for one', (name) => {
    expect(drawnByProcessor(name)).toBe(true);
  });

  it.each(['Apple GPU', 'ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)', 'Adreno (TM) 640', 'Mali-G78', 'ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11 vs_5_0 ps_5_0, D3D11)', 'WebKit WebGL', ''])(
    'takes %s for a graphics card, or for a browser that does not say',
    (name) => {
      expect(drawnByProcessor(name)).toBe(false);
    },
  );
});

describe('createSilk in a browser that would draw it with its processor', () => {
  it.each([
    ['its fuller answer', { unmasked: 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (LLVM 10.0.0) (0x0000C0DE)), SwiftShader driver)' }],
    ['its plain answer', { renderer: 'llvmpipe (LLVM 15.0.7, 256 bits)' }],
    ['its fuller answer, whatever the plain one is', { renderer: 'WebKit WebGL', unmasked: 'Google SwiftShader' }],
  ])('returns nothing, adds no element and gives the context back: known by %s', (_how, names) => {
    const fake = fakeGl(names);
    withGl(fake);
    const page = host();
    expect(createSilk(page, COLOURS)).toBeNull();
    expect(page.querySelector('canvas')).toBeNull();
    expect(fake.loseContext).toHaveBeenCalledTimes(1);
    expect(fake.sources).toEqual([]);
  });

  it('makes the canvas where a graphics card draws it, and where the browser does not say', () => {
    for (const names of [{ unmasked: 'Apple GPU' }, { renderer: 'WebKit WebGL' }, {}]) {
      const fake = fakeGl(names);
      const spy = withGl(fake);
      const silk = createSilk(host(), COLOURS);
      expect(silk).not.toBeNull();
      silk!.stop();
      spy.mockRestore();
    }
  });

  it('makes the canvas when asking what draws it throws: that is not a reason to go without', () => {
    const fake = fakeGl();
    fake.gl.getParameter = () => {
      throw new Error('not telling');
    };
    withGl(fake);
    expect(createSilk(host(), COLOURS)).not.toBeNull();
  });
});

describe('createSilk', () => {
  it('names the three colours it needs', () => {
    expect(SILK_COLOURS).toEqual(['graphite', 'green', 'red']);
  });

  it.each(SILK_COLOURS)('makes no canvas at all when the page gives no %s', (name) => {
    const asked = withGl(fakeGl());
    const create = vi.spyOn(document, 'createElement');
    const el = host();
    create.mockClear();
    expect(createSilk(el, { ...COLOURS, [name]: '' })).toBeNull();
    expect(create).not.toHaveBeenCalled();
    expect(asked).not.toHaveBeenCalled();
  });

  it('puts one canvas first in the page, hidden from screen readers', () => {
    withGl(fakeGl());
    const el = host();
    const silk = createSilk(el, COLOURS);
    expect(silk).not.toBeNull();
    const canvases = el.querySelectorAll('canvas');
    expect(canvases).toHaveLength(1);
    expect(el.firstElementChild).toBe(canvases[0]);
    expect(canvases[0]).toHaveAttribute('aria-hidden', 'true');
    expect(canvases[0]).toHaveClass('hf-silk');
    // Placed by the stylesheet: the content security policy allows no style attribute.
    expect(canvases[0]).not.toHaveAttribute('style');
    silk!.stop();
  });

  it('asks for a context that needs no strong graphics card', () => {
    const asked = withGl(fakeGl());
    createSilk(host(), COLOURS)!.stop();
    // No graphics card to draw with means no canvas: drawn by the processor, it took the frames
    // of the film itself (measured: five pages at once, frames of 77 to 117ms where they were 17).
    expect(asked).toHaveBeenCalledWith('webgl', expect.objectContaining({ alpha: false, antialias: false, powerPreference: 'low-power', failIfMajorPerformanceCaveat: true }));
  });

  it('types no colour in its shaders: every one is handed in from the page', () => {
    const fake = fakeGl();
    withGl(fake);
    const silk = createSilk(host(), COLOURS)!;
    expect(fake.sources).toHaveLength(2);
    for (const source of fake.sources) {
      expect(source).not.toMatch(/#[0-9a-f]{3,8}\b/i);
      // A colour typed in would be a vec3 of three numbers.
      expect(source).not.toMatch(/vec3\(\s*[\d.]+\s*,\s*[\d.]+\s*,\s*[\d.]+\s*\)/);
    }
    expect(fake.uniforms.get('graphite')).toEqual([17 / 255, 19 / 255, 23 / 255]);
    expect(fake.uniforms.get('green')).toEqual([61 / 255, 168 / 255, 112 / 255]);
    expect(fake.uniforms.get('red')).toEqual([248 / 255, 113 / 255, 113 / 255]);
    silk.stop();
  });

  it('draws one frame each time it is asked, from the scroll and the time', () => {
    const fake = fakeGl();
    withGl(fake);
    const silk = createSilk(host(), COLOURS)!;
    expect(fake.gl.drawArrays).not.toHaveBeenCalled();
    silk.frame(1.5, 2000);
    expect(fake.gl.drawArrays).toHaveBeenCalledTimes(1);
    expect(fake.uniforms.get('scroll')).toEqual([0.75]);
    // The mock-up's silk starts eight seconds in.
    expect(fake.uniforms.get('time')).toEqual([10]);
    silk.frame(1.5, 2016);
    expect(fake.gl.drawArrays).toHaveBeenCalledTimes(2);
    expect(fake.uniforms.get('time')![0]).toBeCloseTo(10.016, 6);
    silk.stop();
  });

  it('turns greener and takes the alarm’s red a little at a time, not at once', () => {
    const fake = fakeGl();
    withGl(fake);
    const silk = createSilk(host(), COLOURS)!;
    silk.frame(0, 0);
    expect(fake.uniforms.get('greener')).toEqual([0.25]);
    expect(fake.uniforms.get('alarm')).toEqual([0]);

    const held = FILM.check[0] + ((CHECK.heldFrom + CHECK.heldTo) / 2) * (FILM.check[1] - FILM.check[0]);
    silk.frame(held, 16);
    const alarm = fake.uniforms.get('alarm')![0];
    expect(alarm).toBeGreaterThan(0);
    expect(alarm).toBeLessThan(0.3);
    for (let t = 32; t < 3000; t += 16) silk.frame(held, t);
    expect(fake.uniforms.get('alarm')![0]).toBeCloseTo(1, 3);

    silk.frame(4, 3016);
    const green = fake.uniforms.get('greener')![0];
    expect(green).toBeGreaterThan(0.25);
    expect(green).toBeLessThan(0.4);
    for (let t = 3032; t < 9000; t += 16) silk.frame(4, t);
    expect(fake.uniforms.get('greener')![0]).toBeCloseTo(0.9, 3);
    expect(fake.uniforms.get('alarm')![0]).toBeCloseTo(0, 3);
    silk.stop();
  });

  it('eases by the time that passed, so a slow screen ends in the same place', () => {
    const run = (step: number) => {
      const fake = fakeGl();
      withGl(fake);
      const silk = createSilk(host(), COLOURS)!;
      silk.frame(0, 0);
      for (let t = step; t <= 960; t += step) silk.frame(4, t);
      const green = fake.uniforms.get('greener')![0];
      silk.stop();
      vi.restoreAllMocks();
      // Each run on a context of its own: a lost one is not kept for the next.
      fake.options.lost = true;
      return green;
    };
    expect(run(16)).toBeGreaterThan(0.8);
    expect(run(16)).toBeLessThan(0.9);
    expect(run(48)).toBeCloseTo(run(16), 6);
  });

  it('draws at 900px across at most, and to the shape of the screen', () => {
    const fake = fakeGl();
    withGl(fake);
    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(1800);
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(1000);
    const el = host();
    const silk = createSilk(el, COLOURS)!;
    const canvas = el.querySelector('canvas')!;
    expect([canvas.width, canvas.height]).toEqual([900, 500]);
    expect(fake.gl.viewport).toHaveBeenLastCalledWith(0, 0, 900, 500);

    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(390);
    vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(800);
    silk.resize();
    expect([canvas.width, canvas.height]).toEqual([390, 800]);
    expect(fake.gl.viewport).toHaveBeenLastCalledWith(0, 0, 390, 800);
    silk.frame(0, 0);
    expect(fake.uniforms.get('size')).toEqual([390, 800]);
    silk.stop();
  });

  it('takes its canvas away when stopped, and draws no more', () => {
    const fake = fakeGl();
    withGl(fake);
    const el = host();
    const before = el.innerHTML;
    const silk = createSilk(el, COLOURS)!;
    silk.stop();
    expect(el.innerHTML).toBe(before);
    silk.frame(1, 16);
    silk.resize();
    expect(fake.gl.drawArrays).not.toHaveBeenCalled();
    // Stopped twice is stopped once.
    silk.stop();
    expect(el.innerHTML).toBe(before);
  });

  // A browser hands out only so many contexts, and counts one that was given back until it has
  // cleared it away in its own time: WebKit complained at the seventeenth, measured by switching
  // the film off and on twenty times. So the context of a silk that was stopped is kept, and the
  // next silk draws with it.
  describe('made again after it was stopped', () => {
    it('asks the browser for no second context: it is the same canvas, shrunk while it waited', () => {
      const fake = fakeGl();
      const asked = withGl(fake);
      const el = host();
      const first = createSilk(el, COLOURS)!;
      const canvas = el.querySelector('canvas')!;
      first.stop();
      expect(fake.loseContext).not.toHaveBeenCalled();
      expect([canvas.width, canvas.height]).toEqual([1, 1]);

      const second = createSilk(el, COLOURS)!;
      expect(asked).toHaveBeenCalledTimes(1);
      expect(el.firstElementChild).toBe(canvas);
      expect(el.querySelectorAll('canvas')).toHaveLength(1);
      expect(canvas.width).toBeGreaterThan(1);
      // Its shaders are not built a second time.
      expect(fake.sources).toHaveLength(2);
      second.frame(0, 0);
      expect(fake.gl.drawArrays).toHaveBeenCalledTimes(1);
      // The one that was stopped stays stopped.
      first.frame(0, 16);
      first.resize();
      first.stop();
      expect(fake.gl.drawArrays).toHaveBeenCalledTimes(1);
      expect(el.querySelectorAll('canvas')).toHaveLength(1);
    });

    it('starts from the page’s colours and from the shade of where it is, whatever the last one ended on', () => {
      const fake = fakeGl();
      withGl(fake);
      const el = host();
      const first = createSilk(el, COLOURS)!;
      first.frame(FILM.sort[1] + 0.5, 0);
      expect(fake.uniforms.get('greener')![0]).toBeGreaterThan(greenAt(0));
      first.stop();
      fake.uniforms.clear();

      const second = createSilk(el, { ...COLOURS, green: '#8ED3AE' })!;
      expect(fake.uniforms.get('green')).toEqual(readColour('#8ED3AE'));
      second.frame(0, 5000);
      // Its first frame is where the film is, not a step on the way from where the last one was.
      expect(fake.uniforms.get('greener')).toEqual([greenAt(0)]);
      expect(fake.uniforms.get('alarm')).toEqual([alarmAt(0)]);
    });

    it('tells the new caller, and not the old one, when the context is lost', () => {
      const fake = fakeGl();
      withGl(fake);
      const el = host();
      const old = vi.fn();
      const now = vi.fn();
      createSilk(el, COLOURS, old)!.stop();
      createSilk(el, COLOURS, now);
      el.querySelector('canvas')!.dispatchEvent(new Event('webglcontextlost'));
      expect(old).not.toHaveBeenCalled();
      expect(now).toHaveBeenCalledTimes(1);
    });

    it('asks for a new context when the kept one was lost while it waited', () => {
      const lostOne = fakeGl();
      const first = withGl(lostOne);
      const el = host();
      createSilk(el, COLOURS)!.stop();
      lostOne.options.lost = true;
      first.mockRestore();
      const fresh = fakeGl();
      const asked = withGl(fresh);
      const silk = createSilk(el, COLOURS)!;
      expect(asked).toHaveBeenCalledTimes(1);
      silk.frame(0, 0);
      expect(fresh.gl.drawArrays).toHaveBeenCalledTimes(1);
      expect(lostOne.gl.drawArrays).not.toHaveBeenCalled();
      // A lost context cannot be lost again.
      expect(lostOne.loseContext).not.toHaveBeenCalled();
    });

    it('does not keep a context that was lost while it drew: that one is given up', () => {
      const fake = fakeGl();
      const first = withGl(fake);
      const el = host();
      const silk = createSilk(el, COLOURS)!;
      el.querySelector('canvas')!.dispatchEvent(new Event('webglcontextlost'));
      silk.stop();
      first.mockRestore();
      const fresh = fakeGl();
      const asked = withGl(fresh);
      expect(createSilk(el, COLOURS)).not.toBeNull();
      expect(asked).toHaveBeenCalledTimes(1);
    });

    it('does not keep a context whose frame the graphics card refused: that one is given back', () => {
      const fake = fakeGl();
      const first = withGl(fake);
      const el = host();
      const silk = createSilk(el, COLOURS)!;
      fake.gl.drawArrays.mockImplementation(() => {
        throw new Error('context gone');
      });
      expect(() => silk.frame(1, 16)).toThrow('context gone');
      // It draws nothing more, and says nothing more.
      expect(() => silk.frame(1, 32)).not.toThrow();
      expect(fake.gl.drawArrays).toHaveBeenCalledTimes(1);
      silk.stop();
      expect(fake.loseContext).toHaveBeenCalledTimes(1);
      first.mockRestore();
      const fresh = fakeGl();
      const asked = withGl(fresh);
      expect(createSilk(el, COLOURS)).not.toBeNull();
      expect(asked).toHaveBeenCalledTimes(1);
    });

    it('does not keep a context for colours it cannot read: it makes nothing, and the kept one waits', () => {
      const fake = fakeGl();
      const asked = withGl(fake);
      const el = host();
      createSilk(el, COLOURS)!.stop();
      expect(createSilk(el, { ...COLOURS, red: 'tomato' })).toBeNull();
      expect(el.querySelector('canvas')).toBeNull();
      expect(createSilk(el, COLOURS)).not.toBeNull();
      expect(asked).toHaveBeenCalledTimes(1);
    });
  });

  it('says so when its context is lost, and draws no more', () => {
    const fake = fakeGl();
    withGl(fake);
    const el = host();
    const lost = vi.fn();
    const silk = createSilk(el, COLOURS, lost)!;
    const canvas = el.querySelector('canvas')!;
    const event = new Event('webglcontextlost', { cancelable: true });
    canvas.dispatchEvent(event);
    expect(lost).toHaveBeenCalledTimes(1);
    silk.frame(1, 16);
    expect(fake.gl.drawArrays).not.toHaveBeenCalled();
    silk.stop();
    expect(el.querySelector('canvas')).toBeNull();
    // After it is stopped the canvas tells nobody anything.
    canvas.dispatchEvent(new Event('webglcontextlost'));
    expect(lost).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['a shader does not compile', { compiles: false }],
    ['the program does not link', { links: false }],
  ])('returns nothing when %s, adds no element and gives the context back', (_why, options) => {
    const fake = fakeGl(options);
    withGl(fake);
    const el = host();
    const before = el.innerHTML;
    expect(createSilk(el, COLOURS)).toBeNull();
    expect(el.innerHTML).toBe(before);
    expect(fake.loseContext).toHaveBeenCalledTimes(1);
  });

  // It is `index.ts` that gives a failing canvas up: an error swallowed here would leave a canvas
  // that draws nothing on the page for good.
  it('does not hide the error of a frame the graphics card refuses', () => {
    const fake = fakeGl();
    withGl(fake);
    const silk = createSilk(host(), COLOURS)!;
    fake.gl.drawArrays.mockImplementation(() => {
      throw new Error('context gone');
    });
    expect(() => silk.frame(1, 16)).toThrow('context gone');
    silk.stop();
  });
});

// ---------- The dots (dust.ts) ----------

/** The colours the dots are handed: four of the page's own, and the six parts of the bar. */
const DOT_COLOURS: Record<string, string> = {
  paper: '#F4F1EC',
  mint: '#8ED3AE',
  green: '#3DA870',
  red: '#F87171',
  'bar-0': '#F4F1EC',
  'bar-1': '#D3CEC4',
  'bar-2': '#B5B0A6',
  'bar-3': '#99958C',
  'bar-4': '#7A766E',
  'bar-5': '#3DA870',
};

/** A layout as the measuring code would give it for a wide screen of 1440 by 800. */
const LAYOUT: FilmLayout = {
  oneColumn: false,
  compact: false,
  stageW: 1440,
  stageH: 800,
  W: 1240,
  L: 100,
  sheetW: 600,
  sheetH: 632,
  rest: { sheetH: 632, rowH: 41, headH: 92 },
  rowH: 41,
  headH: 92,
  hero: { x: 1080, y: 560, s: 1.1 },
  check: { x: 1040, y: 434 },
  barY: 400,
  barH: 160,
  hop: 40,
  nameShift: 60,
  depth: 1,
};

/** The same numbers every run. */
function seeded(seed = 7): () => number {
  let s = seed;
  return () => {
    s = (Math.imul(s, 1664525) + 0x3c6ef35f) >>> 0;
    return s / 2 ** 32;
  };
}

/** The dots' numbers at a moment: `u` screens into the film, long after they arrived. */
const dots = (u: number, ending = Number.NEGATIVE_INFINITY, t = 60_000, scale = 1, wide = 1440) =>
  dustValues(filmPose(u, LAYOUT), LAYOUT, ending, { u, t, scale }, wide);

/** Runs `fn` on a screen of this size, and puts the screen back. */
function onScreen(wide: number, tall: number, ratio: number, fn: () => void): void {
  const was = { wide: window.innerWidth, tall: window.innerHeight, ratio: window.devicePixelRatio };
  window.innerWidth = wide;
  window.innerHeight = tall;
  window.devicePixelRatio = ratio;
  try {
    fn();
  } finally {
    window.innerWidth = was.wide;
    window.innerHeight = was.tall;
    window.devicePixelRatio = was.ratio;
  }
}

describe('dotCount', () => {
  it('is 2,400 below 1000px wide and 9,000 from there up', () => {
    expect(dotCount(999)).toBe(2400);
    expect(dotCount(1000)).toBe(9000);
    expect(dotCount(320)).toBe(2400);
    expect(dotCount(2560)).toBe(9000);
  });

  it('is the smaller number for a width nobody can say', () => {
    expect(dotCount(Number.NaN)).toBe(2400);
    expect(dotCount(0)).toBe(2400);
  });
});

describe('rupeeSigns', () => {
  // A phone's share of the dots: the sign has to read as whole with these.
  const count = 2400;
  const flat = rupeeSigns(count, seeded());
  const points = Array.from({ length: count }, (_, i): [number, number] => [flat[i * 2], flat[i * 2 + 1]]);
  const some = (test: (x: number, y: number) => boolean) => points.filter(([x, y]) => test(x, y)).length;

  it('gives every dot a place inside a box one unit tall and seven tenths as wide, round its middle', () => {
    expect(flat).toHaveLength(count * 2);
    for (const [x, y] of points) {
      expect(Math.abs(x)).toBeLessThanOrEqual(0.36);
      expect(Math.abs(y)).toBeLessThanOrEqual(0.51);
    }
    // And it fills that box from side to side and from top to bottom.
    expect(some((x) => x < -0.33)).toBeGreaterThan(0);
    expect(some((x) => x > 0.33)).toBeGreaterThan(0);
    expect(some((_, y) => y < -0.48)).toBeGreaterThan(0);
    expect(some((_, y) => y > 0.48)).toBeGreaterThan(0);
  });

  it('has two heavy bars that reach past the bowl, with a clear line between them', () => {
    expect(some((x, y) => x > 0.26 && y > -0.49 && y < -0.37)).toBeGreaterThan(20);
    expect(some((x, y) => x > 0.26 && y > -0.23 && y < -0.11)).toBeGreaterThan(20);
    expect(some((x, y) => x > 0.26 && y > -0.34 && y < -0.26)).toBe(0);
  });

  it('has a bowl that is open inside, above the second bar and below it', () => {
    // Left of where the inside of the bowl starts to curve.
    expect(some((x, y) => x > -0.33 && x < -0.1 && y > -0.31 && y < -0.255)).toBe(0);
    expect(some((x, y) => x > -0.33 && x < -0.1 && y > -0.085 && y < -0.03)).toBe(0);
    // The bowl itself, at its widest.
    expect(some((x, y) => x > 0.06 && x < 0.2 && y > -0.2 && y < -0.14)).toBeGreaterThan(10);
  });

  it('has a heavy leg that runs down to the right, with nothing beside it', () => {
    expect(some((x, y) => y > 0.4 && x > 0.0)).toBeGreaterThan(40);
    expect(some((x, y) => x < -0.22 && y > 0.3)).toBe(0);
    expect(some((x, y) => x > 0.15 && y > 0.2 && y < 0.3)).toBe(0);
  });

  it('puts every dot in the sign, to within the grain of its edge', () => {
    const grain = 0.008;
    for (const [x, y] of points) {
      const near = [
        [0, 0],
        [grain, 0],
        [-grain, 0],
        [0, grain],
        [0, -grain],
      ].some(([dx, dy]) => inRupeeSign(x + dx, y + dy));
      expect(near, `${x}, ${y}`).toBe(true);
    }
  });

  it('spreads the dots evenly: no two on top of one another', () => {
    // Scattered by chance, some pairs of 2,400 dots land many times nearer than this, and the sign
    // is clumps and holes.
    let nearest = Infinity;
    for (let a = 0; a < count; a += 1) {
      for (let b = a + 1; b < count; b += 1) {
        const d = Math.hypot(points[a][0] - points[b][0], points[a][1] - points[b][1]);
        if (d < nearest) nearest = d;
      }
    }
    expect(nearest).toBeGreaterThan(0.003);
  });

  it('spreads the dots evenly: no hole anywhere in the sign', () => {
    // Every place well inside the sign has a dot near it.
    const reach = 0.022;
    let probes = 0;
    for (let y = -0.5; y <= 0.5; y += 0.02) {
      for (let x = -0.35; x <= 0.35; x += 0.02) {
        const inside = inRupeeSign(x, y) && inRupeeSign(x + 0.01, y) && inRupeeSign(x - 0.01, y) && inRupeeSign(x, y + 0.01) && inRupeeSign(x, y - 0.01);
        if (!inside) continue;
        probes += 1;
        expect(
          points.some(([px, py]) => Math.hypot(px - x, py - y) <= reach),
          `${x.toFixed(2)}, ${y.toFixed(2)}`,
        ).toBe(true);
      }
    }
    expect(probes).toBeGreaterThan(500);
  });

  it('is as whole with a wide screen’s dots, and gives none for none', () => {
    const many = rupeeSigns(9000, seeded());
    expect(many).toHaveLength(18000);
    for (let i = 0; i < 9000; i += 1) {
      expect(Math.abs(many[i * 2])).toBeLessThanOrEqual(0.36);
      expect(Math.abs(many[i * 2 + 1])).toBeLessThanOrEqual(0.51);
    }
    expect(rupeeSigns(0)).toHaveLength(0);
    expect(rupeeSigns(1, seeded())).toHaveLength(2);
  });
});

describe('inRupeeSign', () => {
  it('knows the strokes of the sign from the spaces in it and round it', () => {
    // The top bar, the second bar, the bowl at its widest, the leg.
    expect(inRupeeSign(0.3, -0.43)).toBe(true);
    expect(inRupeeSign(0.3, -0.17)).toBe(true);
    expect(inRupeeSign(0.13, -0.3)).toBe(true);
    expect(inRupeeSign(0.1, 0.4)).toBe(true);
    // Between the bars, inside the bowl, beside the leg, outside the box.
    expect(inRupeeSign(0.3, -0.3)).toBe(false);
    expect(inRupeeSign(-0.2, -0.28)).toBe(false);
    expect(inRupeeSign(-0.3, 0.4)).toBe(false);
    expect(inRupeeSign(0.3, 0.3)).toBe(false);
    expect(inRupeeSign(0.5, 0)).toBe(false);
    expect(inRupeeSign(0, 0.6)).toBe(false);
  });
});

describe('dustHomes', () => {
  const count = 9000;
  const homes = dustHomes(count, seeded());

  it('gives every dot a row of the statement, and that row’s part of the bar', () => {
    expect(homes).toHaveLength(count * 4);
    for (let i = 0; i < count; i += 1) {
      const row = homes[i * 4];
      expect(Number.isInteger(row)).toBe(true);
      expect(row).toBeGreaterThanOrEqual(0);
      expect(row).toBeLessThan(SAMPLE_ROWS.length);
      expect(homes[i * 4 + 1]).toBe(PART_OF_ROW[row]);
    }
  });

  it('shares the dots between the parts as the money is shared', () => {
    BAR_PARTS.forEach((part, p) => {
      let n = 0;
      for (let i = 0; i < count; i += 1) if (homes[i * 4 + 1] === p) n += 1;
      expect(Math.abs(n / count - part.amount / TOTALS.moneyIn)).toBeLessThan(0.02);
    });
  });

  it('gives every dot a place in the rupee sign', () => {
    for (let i = 0; i < count; i += 1) {
      expect(Math.abs(homes[i * 4 + 2])).toBeLessThanOrEqual(0.36);
      expect(Math.abs(homes[i * 4 + 3])).toBeLessThanOrEqual(0.51);
    }
  });

  it('gives each row’s dots places all over the sign, not one corner of it', () => {
    // A row's dots fly to the sign together: were they one patch of it, the sign would be drawn
    // patch by patch. The biggest row's dots reach every quarter of the box.
    const rows = new Map<number, [number, number][]>();
    for (let i = 0; i < count; i += 1) {
      const list = rows.get(homes[i * 4]) ?? [];
      list.push([homes[i * 4 + 2], homes[i * 4 + 3]]);
      rows.set(homes[i * 4], list);
    }
    const biggest = [...rows.values()].sort((a, b) => b.length - a.length)[0];
    expect(biggest.some(([x, y]) => x < 0 && y < 0)).toBe(true);
    expect(biggest.some(([x, y]) => x > 0 && y < 0)).toBe(true);
    expect(biggest.some(([x, y]) => x < 0 && y > 0)).toBe(true);
    expect(biggest.some(([x, y]) => x > 0 && y > 0.2)).toBe(true);
  });
});

describe('dustRects', () => {
  const sheetX = LAYOUT.check.x - LAYOUT.sheetW / 2;
  const sheetY = LAYOUT.check.y - LAYOUT.sheetH / 2;

  it('starts each row’s dots where the row stands once the statement is sorted, on the screen', () => {
    const k = 0.8;
    const { from } = dustRects(LAYOUT, k);
    const sorted = filmPose(FILM.see[0], LAYOUT);
    expect(from).toHaveLength(SAMPLE_ROWS.length * 4);
    sorted.rows.forEach((row, i) => {
      expect(from[i * 4]).toBeCloseTo((sheetX + row.x) * k, 3);
      expect(from[i * 4 + 1]).toBeCloseTo((sheetY + row.y) * k, 3);
      expect(from[i * 4 + 2]).toBeCloseTo(LAYOUT.sheetW * k, 3);
      expect(from[i * 4 + 3]).toBeCloseTo(LAYOUT.rowH * k, 3);
    });
  });

  it('ends them where the film puts that row in the bar', () => {
    const { to } = dustRects(LAYOUT, 1);
    const end = filmPose(FILM.end, LAYOUT);
    end.rows.forEach((row, i) => {
      expect(to[i * 4]).toBeCloseTo(sheetX + row.x, 3);
      expect(to[i * 4 + 1]).toBeCloseTo(LAYOUT.barY, 3);
      expect(to[i * 4 + 2]).toBeCloseTo(row.w, 3);
      expect(to[i * 4 + 3]).toBeCloseTo(LAYOUT.barH, 3);
      // Inside the bar, whatever the row.
      expect(to[i * 4]).toBeGreaterThanOrEqual(LAYOUT.L - 0.001);
      expect(to[i * 4] + to[i * 4 + 2]).toBeLessThanOrEqual(LAYOUT.L + LAYOUT.W + 0.001);
    });
  });
});

describe('dustValues', () => {
  it('lets the dots into the air over the film’s first two seconds', () => {
    expect(dots(0, undefined, 0).air).toBe(0);
    expect(dots(0, undefined, DUST.arrive[0]).air).toBe(0);
    const part = dots(0, undefined, 600).air;
    expect(part).toBeGreaterThan(0);
    expect(part).toBeLessThan(1);
    expect(dots(0, undefined, DUST.arrive[1]).air).toBe(1);
  });

  it('draws them into the rows as the sorting ends, and leaves none in the air', () => {
    expect(dots(DUST.gather[0]).gather).toBe(0);
    expect(dots(DUST.gather[0]).air).toBe(1);
    expect(dots(2.7).gather).toBeGreaterThan(0);
    expect(dots(2.7).air).toBeLessThan(1);
    expect(dots(DUST.airGone[1]).air).toBe(0);
    expect(dots(DUST.gather[1]).gather).toBe(1);
    expect(dots(3.6).air).toBe(0);
  });

  it('sends each row’s dots to the bar as far as the film has sent the row', () => {
    expect(dots(2.9).flight).toEqual(SAMPLE_ROWS.map(() => 0));
    const u = 3.5;
    const pose = filmPose(u, LAYOUT);
    expect(dots(u).flight).toEqual(pose.rows.map((row) => row.toPart));
    expect(dots(u).flight.some((f) => f > 0 && f < 1)).toBe(true);
  });

  it('lets them go once the film is over: back in the air under half a screen later', () => {
    const after = dots(FILM.end);
    expect(after.flight).toEqual(SAMPLE_ROWS.map(() => 0));
    expect(after.gather).toBe(0);
    expect(after.air).toBe(0);
    expect(dots(FILM.end + DUST.airBack / 2).air).toBeCloseTo(0.5, 6);
    expect(dots(FILM.end + DUST.airBack).air).toBe(1);
    expect(dots(9).air).toBe(1);
  });

  it('lights sparks along the line the check is reading, where that line is on the screen', () => {
    const u = 1.5;
    const k = 0.8;
    const pose = filmPose(u, LAYOUT);
    expect(pose.beam.opacity).toBeGreaterThan(0);
    const { beam } = dots(u, undefined, undefined, k);
    expect(beam[0]).toBeCloseTo(pose.sheet.x * k, 6);
    expect(beam[1]).toBeCloseTo((pose.sheet.y + pose.beam.y + BEAM_ABOVE) * k, 6);
    expect(beam[2]).toBeCloseTo(LAYOUT.sheetW * k, 6);
    expect(beam[3]).toBe(pose.beam.opacity);
    expect(dots(0.5).beam[3]).toBe(0);
  });

  it('shakes and reddens with the alarm of the held row', () => {
    const held = FILM.check[0] + ((CHECK.heldFrom + CHECK.heldTo) / 2) * (FILM.check[1] - FILM.check[0]);
    expect(dots(held).alarm).toBeCloseTo(1, 6);
    expect(dots(1.1).alarm).toBe(0);
  });

  it('drifts with the page: the scroll it is told is in px of the screen', () => {
    expect(dots(2, undefined, undefined, 0.5).scroll).toBe(2 * 800 * 0.5);
  });

  describe('at the ending', () => {
    const END = 6;

    it('has no sign while the ending is far, or is not held on the screen at all', () => {
      for (const far of [Number.NEGATIVE_INFINITY, -3, -1, DUST.signIn[0], Number.NaN]) {
        const v = dots(END, far);
        expect(v.sign).toEqual([0, 0, 0, 0]);
        expect(v.burst).toBe(0);
        expect(v.air).toBe(1);
      }
    });

    it('closes into the sign as the ending comes up the screen, in the middle of its dark room', () => {
      const coming = dots(END, -0.4);
      expect(coming.sign[3]).toBeGreaterThan(0);
      expect(coming.sign[3]).toBeLessThan(1);
      expect(coming.sign[0]).toBe(720);
      // The ending's top edge is four tenths of a screen down: the sign is 46% of a screen under it.
      expect(coming.sign[1]).toBeCloseTo((0.4 + 0.46) * 800, 6);
      // As tall as 56% of the screen, or 74% of its width where that is less.
      expect(coming.sign[2]).toBeCloseTo(0.56 * 800, 6);
      expect(dots(END, -0.4, undefined, 1, 390).sign[2]).toBeCloseTo(0.74 * 390, 6);

      const there = dots(END, 0);
      expect(there.sign).toEqual([720, 0.46 * 800, 0.56 * 800, 1]);
      expect(there.burst).toBe(0);
    });

    it('measures the sign on the screen as the stage is drawn, not as it is laid out', () => {
      const small = dots(END, 0, undefined, 0.5);
      expect(small.sign[1]).toBeCloseTo(0.46 * 400, 6);
      expect(small.sign[2]).toBeCloseTo(0.56 * 400, 6);
    });

    it('clears the air round the sign, bursts, and is gone before the paper is whole', () => {
      expect(dots(END, DUST.airOut[0]).air).toBe(1);
      expect(dots(END, DUST.airOut[1]).air).toBe(0);
      expect(dots(END, DUST.burst[0]).burst).toBe(0);
      expect(dots(END, DUST.burst[1]).burst).toBe(1);
      expect(dots(END, DUST.signOut[0]).sign[3]).toBe(1);
      expect(dots(END, DUST.signOut[1]).sign[3]).toBe(0);
      const past = dots(END, 1);
      expect(past.sign).toEqual([0, 0, 0, 0]);
      expect(past.air).toBe(0);
      expect(dots(END, Number.POSITIVE_INFINITY)).toEqual(past);
    });
  });

  // On a phone a throw as wide as a desktop's would cover the heading above the bar with dots.
  it('throws a row’s dots less far on a narrower screen, down to a least', () => {
    const reach = (wide: number) => dustValues(filmPose(3.5, LAYOUT), LAYOUT, Number.NEGATIVE_INFINITY, { u: 3.5, t: 5000, scale: 1 }, wide).reach;
    expect(reach(DUST.throwFull)).toBe(1);
    expect(reach(2560)).toBe(1);
    expect(reach(DUST.throwFull / 2)).toBe(0.5);
    expect(reach(390)).toBe(DUST.throwLeast);
    expect(reach(0)).toBe(DUST.throwLeast);
    expect(reach(Number.NaN)).toBe(DUST.throwLeast);
  });

  it('never hands the graphics card a number it cannot use', () => {
    for (const u of [Number.NaN, -2, 0, 2.7, 99]) {
      for (const ending of [Number.NaN, Number.NEGATIVE_INFINITY, -0.5, 0.3, Number.POSITIVE_INFINITY]) {
        const v = dustValues(filmPose(u, LAYOUT), LAYOUT, ending, { u, t: Number.NaN, scale: 1 }, 1440);
        const all = [v.air, v.gather, v.alarm, v.burst, v.scroll, v.time, v.reach, ...v.flight, ...v.beam, ...v.sign];
        expect(all.every(Number.isFinite)).toBe(true);
      }
    }
  });
});

describe('createDust', () => {
  const pose = (u: number) => filmPose(u, LAYOUT);
  const at = (u: number, t = 60_000) => ({ u, t, scale: 1 });

  it('names the colours it needs: four of the page’s, and one for each part of the bar', () => {
    expect(DUST_COLOURS).toEqual(['paper', 'mint', 'green', 'red']);
    expect(DUST_PARTS).toEqual(BAR_PARTS.map((_, i) => `bar-${i}`));
  });

  it.each(Object.keys(DOT_COLOURS))('makes no canvas at all when the page gives no %s', (name) => {
    const asked = withGl(fakeGl());
    const create = vi.spyOn(document, 'createElement');
    const el = host();
    create.mockClear();
    expect(createDust(el, { ...DOT_COLOURS, [name]: '' })).toBeNull();
    expect(create).not.toHaveBeenCalled();
    expect(asked).not.toHaveBeenCalled();
  });

  it('returns nothing and adds no element in a browser without WebGL', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const el = host();
    const before = el.innerHTML;
    expect(createDust(el, DOT_COLOURS)).toBeNull();
    expect(el.innerHTML).toBe(before);
  });

  it('returns nothing where the processor would draw it, and gives that context back', () => {
    const fake = fakeGl({ renderer: 'Google SwiftShader' });
    withGl(fake);
    const el = host();
    expect(createDust(el, DOT_COLOURS)).toBeNull();
    expect(el.querySelector('canvas')).toBeNull();
    expect(fake.loseContext).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['a shader does not compile', { compiles: false }],
    ['the program does not link', { links: false }],
  ])('returns nothing when %s, adds no element and gives the context back', (_why, options) => {
    const fake = fakeGl(options);
    withGl(fake);
    const el = host();
    const before = el.innerHTML;
    expect(createDust(el, DOT_COLOURS)).toBeNull();
    expect(el.innerHTML).toBe(before);
    expect(fake.loseContext).toHaveBeenCalledTimes(1);
  });

  it('puts one canvas in the page, hidden from screen readers and placed by the stylesheet', () => {
    withGl(fakeGl());
    const el = host();
    const dust = createDust(el, DOT_COLOURS);
    expect(dust).not.toBeNull();
    const canvases = el.querySelectorAll('canvas');
    expect(canvases).toHaveLength(1);
    expect(el.firstElementChild).toBe(canvases[0]);
    expect(canvases[0]).toHaveAttribute('aria-hidden', 'true');
    expect(canvases[0]).toHaveClass('hf-dust');
    expect(canvases[0]).not.toHaveAttribute('style');
    dust!.stop();
  });

  it('asks for a see-through context that needs no strong graphics card, and adds light to light', () => {
    const fake = fakeGl();
    const asked = withGl(fake);
    const dust = createDust(host(), DOT_COLOURS)!;
    expect(asked).toHaveBeenCalledWith('webgl', expect.objectContaining({ alpha: true, antialias: false, powerPreference: 'low-power', failIfMajorPerformanceCaveat: true }));
    expect(fake.gl.enable).toHaveBeenCalledWith(fake.gl.BLEND);
    expect(fake.gl.blendFunc).toHaveBeenCalledWith(fake.gl.ONE, fake.gl.ONE);
    dust.stop();
  });

  it('types no colour, row count or bar part in its shaders: each comes from the page and its data', () => {
    const fake = fakeGl();
    withGl(fake);
    const dust = createDust(host(), DOT_COLOURS)!;
    expect(fake.sources).toHaveLength(2);
    for (const source of fake.sources) {
      expect(source).not.toMatch(/#[0-9a-f]{3,8}\b/i);
      expect(source).not.toMatch(/vec3\(\s*[\d.]+\s*,\s*[\d.]+\s*,\s*[\d.]+\s*\)/);
    }
    expect(fake.sources[0]).toContain(`from[${SAMPLE_ROWS.length}]`);
    expect(fake.sources[0]).toContain(`flight[${SAMPLE_ROWS.length}]`);
    expect(fake.sources[0]).toContain(`part[${BAR_PARTS.length}]`);
    expect(fake.uniforms.get('paper')).toEqual([244 / 255, 241 / 255, 236 / 255]);
    expect(fake.uniforms.get('mint')).toEqual([142 / 255, 211 / 255, 174 / 255]);
    expect(fake.uniforms.get('green')).toEqual([61 / 255, 168 / 255, 112 / 255]);
    expect(fake.uniforms.get('red')).toEqual([248 / 255, 113 / 255, 113 / 255]);
    const parts = fake.uniforms.get('part')!;
    expect(parts).toHaveLength(BAR_PARTS.length * 3);
    // The second part of the bar, and the last (what was kept).
    expect(parts.slice(3, 6).map((x) => Math.round(x * 255))).toEqual([211, 206, 196]);
    expect(parts.slice(15, 18).map((x) => Math.round(x * 255))).toEqual([61, 168, 112]);
    dust.stop();
  });

  it('draws 9,000 dots on a wide screen each time it is asked, on a canvas wiped clean', () => {
    const fake = fakeGl();
    withGl(fake);
    onScreen(1440, 800, 1, () => {
      const dust = createDust(host(), DOT_COLOURS)!;
      expect(fake.buffers.map((b) => b.length)).toEqual([9000 * 4, 9000 * 4]);
      expect(fake.gl.drawArrays).not.toHaveBeenCalled();
      dust.frame(pose(1.5), LAYOUT, Number.NEGATIVE_INFINITY, at(1.5, 2000));
      expect(fake.gl.clear).toHaveBeenCalledTimes(1);
      expect(fake.gl.drawArrays).toHaveBeenCalledTimes(1);
      expect(fake.gl.drawArrays).toHaveBeenLastCalledWith(fake.gl.POINTS, 0, 9000);
      expect(fake.uniforms.get('time')).toEqual([2]);
      expect(fake.uniforms.get('size')).toEqual([1440, 800]);
      dust.frame(pose(1.5), LAYOUT, Number.NEGATIVE_INFINITY, at(1.5, 2016));
      expect(fake.gl.drawArrays).toHaveBeenCalledTimes(2);
      dust.stop();
    });
  });

  it('wipes the canvas once and draws nothing while no dot can be seen', () => {
    const fake = fakeGl();
    withGl(fake);
    const dust = createDust(host(), DOT_COLOURS)!;
    // Every payment has landed and the air is empty.
    const u = 4.2;
    expect(dustValues(pose(u), LAYOUT, Number.NEGATIVE_INFINITY, at(u), 1024).air).toBe(0);
    dust.frame(pose(u), LAYOUT, Number.NEGATIVE_INFINITY, at(u));
    dust.frame(pose(u), LAYOUT, Number.NEGATIVE_INFINITY, at(u, 60_016));
    expect(fake.gl.clear).toHaveBeenCalledTimes(1);
    expect(fake.gl.drawArrays).not.toHaveBeenCalled();
    // And again from the first frame one shows.
    dust.frame(pose(5), LAYOUT, Number.NEGATIVE_INFINITY, at(5));
    expect(fake.gl.drawArrays).toHaveBeenCalledTimes(1);
    dust.stop();
  });

  it('hands the graphics card what `dustValues` and `dustRects` worked out', () => {
    const fake = fakeGl();
    withGl(fake);
    onScreen(1440, 800, 1, () => {
      const dust = createDust(host(), DOT_COLOURS)!;
      const u = 3.5;
      dust.frame(pose(u), LAYOUT, -0.2, at(u));
      const want = dustValues(pose(u), LAYOUT, -0.2, at(u), 1440);
      const rects = dustRects(LAYOUT, 1);
      expect(fake.uniforms.get('flight')).toEqual(Array.from(new Float32Array(want.flight)));
      expect(fake.uniforms.get('from')).toEqual(Array.from(rects.from));
      expect(fake.uniforms.get('to')).toEqual(Array.from(rects.to));
      expect(fake.uniforms.get('mark')).toEqual(want.sign);
      expect(fake.uniforms.get('beam')).toEqual(want.beam);
      expect(fake.uniforms.get('air')).toEqual([want.air]);
      expect(fake.uniforms.get('gather')).toEqual([want.gather]);
      expect(fake.uniforms.get('alarm')).toEqual([want.alarm]);
      expect(fake.uniforms.get('burst')).toEqual([want.burst]);
      expect(fake.uniforms.get('scroll')).toEqual([want.scroll]);
      expect(fake.uniforms.get('reach')).toEqual([want.reach]);
      dust.stop();
    });
  });

  it('draws 2,400 on a narrow one, and changes over when the screen does', () => {
    const fake = fakeGl();
    withGl(fake);
    let dust: ReturnType<typeof createDust> = null;
    onScreen(390, 800, 3, () => {
      dust = createDust(host(), DOT_COLOURS)!;
      dust.frame(pose(0), LAYOUT, Number.NEGATIVE_INFINITY, at(0));
      expect(fake.gl.drawArrays).toHaveBeenLastCalledWith(fake.gl.POINTS, 0, 2400);
    });
    onScreen(1000, 800, 1, () => {
      dust!.resize();
      dust!.frame(pose(0), LAYOUT, Number.NEGATIVE_INFINITY, at(0));
      expect(fake.gl.drawArrays).toHaveBeenLastCalledWith(fake.gl.POINTS, 0, 9000);
      expect(fake.buffers.map((b) => b.length)).toEqual([2400 * 4, 2400 * 4, 9000 * 4, 9000 * 4]);
      // The same screen again fills nothing afresh.
      dust!.resize();
      expect(fake.buffers).toHaveLength(4);
      dust!.stop();
    });
  });

  it('is drawn at the screen’s own sharpness up to twice, and at 2600px across at most', () => {
    const fake = fakeGl();
    withGl(fake);
    const el = host();
    onScreen(390, 800, 3, () => {
      const dust = createDust(el, DOT_COLOURS)!;
      const canvas = el.querySelector('canvas')!;
      expect([canvas.width, canvas.height]).toEqual([780, 1600]);
      dust.frame(pose(0), LAYOUT, Number.NEGATIVE_INFINITY, at(0));
      expect(fake.uniforms.get('ratio')).toEqual([2]);
      expect(fake.uniforms.get('size')).toEqual([390, 800]);
      onScreen(3840, 2000, 2, () => {
        dust.resize();
        expect([canvas.width, canvas.height]).toEqual([2600, 1354]);
      });
      dust.stop();
    });
  });

  it('takes its canvas and its dots away when stopped, and draws no more', () => {
    const fake = fakeGl();
    withGl(fake);
    const el = host();
    const dust = createDust(el, DOT_COLOURS)!;
    dust.stop();
    expect(el.querySelector('canvas')).toBeNull();
    expect(fake.gl.deleteBuffer).toHaveBeenCalledTimes(2);
    dust.frame(pose(0), LAYOUT, Number.NEGATIVE_INFINITY, at(0));
    dust.resize();
    expect(fake.gl.drawArrays).not.toHaveBeenCalled();
    expect(() => dust.stop()).not.toThrow();
    expect(fake.loseContext).not.toHaveBeenCalled();
  });

  it('made again after it was stopped, asks the browser for no second context', () => {
    const fake = fakeGl();
    const asked = withGl(fake);
    const el = host();
    createDust(el, DOT_COLOURS)!.stop();
    const again = createDust(el, DOT_COLOURS)!;
    expect(asked).toHaveBeenCalledTimes(1);
    expect(el.querySelectorAll('canvas')).toHaveLength(1);
    again.frame(pose(0), LAYOUT, Number.NEGATIVE_INFINITY, at(0));
    expect(fake.gl.drawArrays).toHaveBeenCalledTimes(1);
    again.stop();
  });

  it('keeps a context of its own: the silk’s is not the dots’', () => {
    const asked = withGl(fakeGl());
    const el = host();
    createSilk(el, COLOURS)!.stop();
    const dust = createDust(el, DOT_COLOURS)!;
    expect(asked).toHaveBeenCalledTimes(2);
    expect(el.querySelector('canvas')).toHaveClass('hf-dust');
    dust.stop();
  });

  it('says so when its context is lost, draws no more, and does not keep that context', () => {
    const fake = fakeGl();
    const asked = withGl(fake);
    const el = host();
    const lost = vi.fn();
    const dust = createDust(el, DOT_COLOURS, lost)!;
    el.querySelector('canvas')!.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
    expect(lost).toHaveBeenCalledTimes(1);
    dust.frame(pose(0), LAYOUT, Number.NEGATIVE_INFINITY, at(0));
    expect(fake.gl.drawArrays).not.toHaveBeenCalled();
    dust.stop();
    expect(fake.loseContext).toHaveBeenCalledTimes(1);
    createDust(el, DOT_COLOURS)!.stop();
    expect(asked).toHaveBeenCalledTimes(2);
  });

  it('does not hide the error of a frame the graphics card refuses, and does not keep that context', () => {
    const fake = fakeGl();
    withGl(fake);
    const dust = createDust(host(), DOT_COLOURS)!;
    fake.gl.drawArrays.mockImplementation(() => {
      throw new Error('context gone');
    });
    expect(() => dust.frame(pose(0), LAYOUT, Number.NEGATIVE_INFINITY, at(0))).toThrow('context gone');
    dust.stop();
    expect(fake.loseContext).toHaveBeenCalledTimes(1);
  });
});
