import { RING_PAD, measureRect, ringRect } from './tourGeometry';

describe('ringRect', () => {
  it('places the ring relative to the overlay and pads it', () => {
    expect(RING_PAD).toBe(6);
    expect(ringRect({ x: 100, y: 800, width: 40, height: 40 }, { x: 0, y: 24, width: 390, height: 820 }))
      .toEqual({ x: 94, y: 770, width: 52, height: 52 });
  });

  it('has no ring without a target, without an origin, or for a zero-size target', () => {
    const o = { x: 0, y: 0, width: 390, height: 844 };
    expect(ringRect(null, o)).toBeNull();
    expect(ringRect({ x: 1, y: 1, width: 10, height: 10 }, null)).toBeNull();
    expect(ringRect({ x: 1, y: 1, width: 0, height: 10 }, o)).toBeNull();
    expect(ringRect({ x: 1, y: 1, width: 10, height: 0 }, o)).toBeNull();
  });
});

describe('measureRect', () => {
  it('resolves null for a null node or a non-number result', async () => {
    await expect(measureRect(null)).resolves.toBeNull();
    await expect(measureRect({ measureInWindow: (cb) => cb(NaN, 2, 3, 4) })).resolves.toBeNull();
    await expect(measureRect({ measureInWindow: (cb) => cb(1, 2, Infinity, 4) })).resolves.toBeNull();
  });

  it('resolves the measured rect', async () => {
    await expect(measureRect({ measureInWindow: (cb) => cb(1, 2, 3, 4) }))
      .resolves.toEqual({ x: 1, y: 2, width: 3, height: 4 });
  });
});
