import { render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PaymentCard, type CardContent } from './PaymentCard';

const URL = 'upi://pay?pa=meera.test%40okbank&pn=Meera%20Test&am=1250.00&cu=INR';
const CARD: CardContent = {
  amountPaise: 125000, payeeName: 'Meera Test', upiId: 'meera.test@okbank', url: URL, created: new Date(2026, 11, 10),
};

let texts: string[];
let putImageData: ReturnType<typeof vi.fn>;

beforeEach(() => {
  texts = [];
  putImageData = vi.fn();
  const ctx = {
    fillRect: vi.fn(), fillText: (t: string) => texts.push(t), measureText: (t: string) => ({ width: t.length * 10 }),
    createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
    putImageData, beginPath: vi.fn(), roundRect: vi.fn(), fill: vi.fn(),
    set font(_: string) {}, set fillStyle(_: string) {}, set textAlign(_: string) {}, set textBaseline(_: string) {},
    imageSmoothingEnabled: true,
  };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as never);
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (cb: BlobCallback) { cb(new Blob(['png'], { type: 'image/png' })); });
});

afterEach(() => vi.restoreAllMocks());

describe('PaymentCard', () => {
  it('draws the amount, who is paid, the UPI id, how to pay, a warning and the date', async () => {
    const onBlob = vi.fn();
    render(<PaymentCard card={CARD} onBlob={onBlob} />);
    await waitFor(() => expect(onBlob).toHaveBeenCalledWith(expect.any(Blob)));
    expect(texts).toEqual(expect.arrayContaining([
      '₹1,250.00', 'Pay to Meera Test', 'meera.test@okbank', 'Scan with a UPI app, or pay to the UPI ID', 'Check the name before you pay.', '10 Dec 2026',
    ]));
    expect(putImageData).toHaveBeenCalledTimes(1);
  });

  it('says the amount is as agreed when the friend chooses it', async () => {
    const onBlob = vi.fn();
    render(<PaymentCard card={{ ...CARD, amountPaise: null, url: URL.replace('&am=1250.00', '') }} onBlob={onBlob} />);
    await waitFor(() => expect(onBlob).toHaveBeenCalled());
    expect(texts).toContain('Amount: as agreed');
    expect(texts).not.toContain('₹1,250.00');
  });

  it('writes September as Sep, as everywhere else in the app', async () => {
    const onBlob = vi.fn();
    render(<PaymentCard card={{ ...CARD, created: new Date(2026, 8, 3) }} onBlob={onBlob} />);
    await waitFor(() => expect(onBlob).toHaveBeenCalled());
    expect(texts).toContain('3 Sep 2026');
  });

  it('loads every face it draws with before drawing, as fonts.ready does not load unused ones', async () => {
    const pending: (() => void)[] = [];
    const load = vi.fn((_face: string) => new Promise<FontFace[]>((r) => { pending.push(() => r([])); }));
    const release = () => pending.forEach((r) => r());
    Object.defineProperty(document, 'fonts', { configurable: true, value: { load, ready: Promise.resolve() } });
    const onBlob = vi.fn();
    render(<PaymentCard card={CARD} onBlob={onBlob} />);
    await waitFor(() => expect(load).toHaveBeenCalled());
    expect(load.mock.calls.map((c) => c[0]).sort()).toEqual(['500 16px Inter', '600 16px Inter', '700 16px Manrope']);
    await new Promise((r) => setTimeout(r, 20));
    expect(texts).toEqual([]);
    release();
    await waitFor(() => expect(onBlob).toHaveBeenCalled());
    // @ts-expect-error -- removing the test's own stand-in
    delete document.fonts;
  });

  it('drops the old image as soon as the card changes, so a stale QR cannot be shared', async () => {
    const pending: (() => void)[] = [];
    Object.defineProperty(document, 'fonts', { configurable: true, value: { load: vi.fn(() => new Promise<FontFace[]>((r) => { pending.push(() => r([])); })), ready: Promise.resolve() } });
    const onBlob = vi.fn();
    const { rerender } = render(<PaymentCard card={CARD} onBlob={onBlob} />);
    pending.splice(0).forEach((r) => r());
    await waitFor(() => expect(onBlob).toHaveBeenLastCalledWith(expect.any(Blob)));
    rerender(<PaymentCard card={{ ...CARD, amountPaise: 50000, url: URL.replace('1250.00', '500.00') }} onBlob={onBlob} />);
    await waitFor(() => expect(onBlob).toHaveBeenLastCalledWith(null));
    pending.splice(0).forEach((r) => r());
    await waitFor(() => expect(onBlob).toHaveBeenLastCalledWith(expect.any(Blob)));
    // @ts-expect-error -- removing the test's own stand-in
    delete document.fonts;
  });

  it('still draws if a face cannot be loaded', async () => {
    Object.defineProperty(document, 'fonts', { configurable: true, value: { load: vi.fn().mockRejectedValue(new Error('offline')), ready: Promise.resolve() } });
    const onBlob = vi.fn();
    render(<PaymentCard card={CARD} onBlob={onBlob} />);
    await waitFor(() => expect(onBlob).toHaveBeenCalledWith(expect.any(Blob)));
    // @ts-expect-error -- removing the test's own stand-in
    delete document.fonts;
  });

  it('is described for a screen reader', () => {
    const { getByRole } = render(<PaymentCard card={CARD} onBlob={() => {}} />);
    expect(getByRole('img', { name: 'Payment QR: ₹1,250.00 to Meera Test, meera.test@okbank' })).toBeInTheDocument();
  });
});
