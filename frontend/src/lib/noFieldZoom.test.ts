import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { stopFieldZoom } from './noFieldZoom';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.0 Mobile/15E148 Safari/604.1';
const IPHONE_CHROME = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/140.0.0.0 Mobile/15E148 Safari/604.1';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.0 Safari/605.1.15';
const ANDROID = 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36';

const PAGE_VIEWPORT = 'width=device-width, initial-scale=1.0';

function viewportOn(userAgent: string, maxTouchPoints: number): string | null {
  vi.stubGlobal('navigator', { userAgent, maxTouchPoints });
  document.head.innerHTML = `<meta name="viewport" content="${PAGE_VIEWPORT}" />`;
  stopFieldZoom();
  return document.querySelector('meta[name="viewport"]')!.getAttribute('content');
}

afterEach(() => {
  vi.unstubAllGlobals();
  document.head.innerHTML = '';
});

describe('stopFieldZoom', () => {
  it.each([['iPhone Safari', IPHONE, 5], ['iPhone Chrome', IPHONE_CHROME, 5], ['iPad, which calls itself a Mac', MAC, 5]])(
    'tells %s not to zoom in on a tapped field', (_name, userAgent, touch) => {
      expect(viewportOn(userAgent, touch)).toBe(`${PAGE_VIEWPORT}, maximum-scale=1`);
    });

  // There the same setting would stop people pinching to zoom.
  it.each([['an Android phone', ANDROID, 5], ['a Mac', MAC, 0]])('leaves %s alone', (_name, userAgent, touch) => {
    expect(viewportOn(userAgent, touch)).toBe(PAGE_VIEWPORT);
  });

  it('does nothing on a page with no viewport tag', () => {
    vi.stubGlobal('navigator', { userAgent: IPHONE, maxTouchPoints: 5 });
    document.head.innerHTML = '';
    expect(() => stopFieldZoom()).not.toThrow();
  });

  it('runs when the app starts, and the page itself never limits zoom for everyone', () => {
    expect(readFileSync(join(__dirname, '../main.tsx'), 'utf8')).toMatch(/^stopFieldZoom\(\);$/m);
    expect(readFileSync(join(__dirname, '../../index.html'), 'utf8')).toContain(`<meta name="viewport" content="${PAGE_VIEWPORT}" />`);
  });
});
