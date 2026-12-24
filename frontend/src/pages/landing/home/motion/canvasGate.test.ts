import { afterEach, describe, expect, it, vi } from 'vitest';
import { canvasAllowed, createFrameWatch, SLOW } from './canvasGate';
import { alarmAt } from './filmPose';
import { createSilk, drawnByProcessor, greenAt, readColour, SILK_COLOURS } from './silk';
import { CHECK, FILM, SILK } from './timeline';

/** The page's own colours, as `index.css` declares them. */
const COLOURS = { graphite: '#111317', green: '#3DA870', red: '#F87171' };

/**
 * A WebGL context that draws nothing and remembers what it was asked. Only what the silk uses.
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
  const gl = {
    VERTEX_SHADER: 1,
    FRAGMENT_SHADER: 2,
    COMPILE_STATUS: 3,
    LINK_STATUS: 4,
    ARRAY_BUFFER: 5,
    STATIC_DRAW: 6,
    FLOAT: 7,
    TRIANGLES: 8,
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
    bufferData: vi.fn(),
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
  return { gl, loseContext, sources, uniforms, options };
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
