import { createHash } from 'crypto';
import jsQR from 'jsqr';
import { describe, expect, it } from 'vitest';
import { qrPixels } from './qrPixels';
import { qrModules } from './upiPay';

const URL = 'upi://pay?pa=meera.test%40okbank&pn=Meera%20Test&am=1250.00&cu=INR';
// The same fingerprint is pinned in mobile/src/lib/upiPay.test.ts: both apps draw this exact QR.
const QR_FINGERPRINT = 'b49c1a91ac4024949c4efe7d180388aada6b74b99a2300129d7da3256931a170';

describe('qrModules', () => {
  it('draws the request as the same 37 by 37 QR the phone draws', () => {
    const rows = qrModules(URL);
    expect(rows).toHaveLength(37);
    const text = rows.map((r) => r.map(Number).join('')).join('\n');
    expect(createHash('sha256').update(text).digest('hex')).toBe(QR_FINGERPRINT);
  });
});

describe('qrPixels', () => {
  it('reads back as exactly the request', () => {
    const { data, size } = qrPixels(qrModules(URL), 18);
    expect(size).toBe((37 + 8) * 18);
    expect(jsQR(data, size, size)?.data).toBe(URL);
  });

  it('is pure black and white, with no grey edges', () => {
    const { data } = qrPixels(qrModules(URL), 18);
    for (let i = 0; i < data.length; i += 4) {
      const px = `${data[i]},${data[i + 1]},${data[i + 2]},${data[i + 3]}`;
      if (px !== '0,0,0,255' && px !== '255,255,255,255') throw new Error(`pixel ${i / 4} is ${px}`);
    }
  });

  it('keeps a four-module white border', () => {
    const { data, size } = qrPixels(qrModules(URL), 18);
    for (let x = 0; x < size; x++) for (const y of [0, 4 * 18 - 1, size - 1]) expect(data[(y * size + x) * 4]).toBe(255);
  });
});
