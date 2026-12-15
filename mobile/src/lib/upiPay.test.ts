import { createHash } from 'crypto';
import { fullAskPaise, parseAmount, paiseLabel, qrModules, reminderText, showsGalleryNotice, upiPayUrl } from './upiPay';

// The same cases, word for word, are in frontend/src/lib/upiPay.test.ts: both apps must build the
// same request from the same answer.
const ID = 'meera.test@okbank';

describe('upiPayUrl', () => {
  it('carries the whole amount, in rupees and paise', () => {
    expect(upiPayUrl({ upiId: ID, payeeName: 'Meera Test', amountPaise: 125000 }))
      .toBe('upi://pay?pa=meera.test%40okbank&pn=Meera%20Test&am=1250.00&cu=INR');
  });
  it('keeps paise exact', () => {
    expect(upiPayUrl({ upiId: ID, payeeName: 'Meera Test', amountPaise: 12575 }))
      .toBe('upi://pay?pa=meera.test%40okbank&pn=Meera%20Test&am=125.75&cu=INR');
  });
  it('leaves the amount out when the friend chooses it', () => {
    expect(upiPayUrl({ upiId: ID, payeeName: 'Meera Test', amountPaise: null }))
      .toBe('upi://pay?pa=meera.test%40okbank&pn=Meera%20Test&cu=INR');
  });
  it('encodes a name that would otherwise break the request', () => {
    expect(upiPayUrl({ upiId: ID, payeeName: 'A & B', amountPaise: 100 }))
      .toBe('upi://pay?pa=meera.test%40okbank&pn=A%20%26%20B&am=1.00&cu=INR');
  });
  it('encodes a name in Devanagari', () => {
    expect(upiPayUrl({ upiId: ID, payeeName: 'मीरा', amountPaise: 100 }))
      .toBe('upi://pay?pa=meera.test%40okbank&pn=%E0%A4%AE%E0%A5%80%E0%A4%B0%E0%A4%BE&am=1.00&cu=INR');
  });
  it('names the payee by the UPI id handle when the account has no name', () => {
    for (const payeeName of [null, '  ']) {
      expect(upiPayUrl({ upiId: ID, payeeName, amountPaise: 100 }))
        .toBe('upi://pay?pa=meera.test%40okbank&pn=meera.test&am=1.00&cu=INR');
    }
  });
});

describe('parseAmount', () => {
  it('reads rupees, paise and an Indian comma', () => {
    expect(parseAmount('1250', 125000)).toEqual({ paise: 125000 });
    expect(parseAmount('125.75', 125000)).toEqual({ paise: 12575 });
    expect(parseAmount('1,250', 125000)).toEqual({ paise: 125000 });
  });
  it('refuses what is not an amount', () => {
    for (const text of ['0', '', '-5', '1.005', 'abc']) {
      expect(parseAmount(text, 125000)).toEqual({ error: 'Enter an amount, such as 500.' });
    }
  });
  it('refuses more than is owed', () => {
    expect(parseAmount('1300', 125000)).toEqual({ error: 'That is more than ₹1,250.00 owed.' });
  });
  it('allows ₹1,00,000, the most one UPI payment can be, and refuses a paisa more', () => {
    expect(parseAmount('100000', 25000000)).toEqual({ paise: 10000000 });
    expect(parseAmount('100000.01', 25000000)).toEqual({ error: 'Each request here can be for up to ₹1,00,000.00. Ask for the rest once this is paid.' });
  });
});

describe('fullAskPaise', () => {
  it('asks for all that is owed up to ₹1,00,000, and ₹1,00,000 above it', () => {
    expect(fullAskPaise(125000)).toBe(125000);
    expect(fullAskPaise(10000000)).toBe(10000000);
    expect(fullAskPaise(10000001)).toBe(10000000);
    expect(fullAskPaise(12345678)).toBe(10000000);
  });
});

describe('showsGalleryNotice', () => {
  it('shows above ₹2,000 and with no amount, not at ₹2,000', () => {
    expect(showsGalleryNotice(200000)).toBe(false);
    expect(showsGalleryNotice(200001)).toBe(true);
    expect(showsGalleryNotice(null)).toBe(true);
  });
});

describe('reminderText', () => {
  it('names the amount and the UPI id', () => {
    expect(reminderText({ upiId: ID, amountPaise: 125000 }))
      .toBe("Hi, a reminder that ₹1,250.00 is still open between us. You can pay with the QR I've sent, or to meera.test@okbank.");
  });
  it('names no amount when the friend chooses it', () => {
    expect(reminderText({ upiId: ID, amountPaise: null }))
      .toBe("Hi, a reminder about the money still open between us. You can pay with the QR I've sent, or to meera.test@okbank.");
  });
});

describe('paiseLabel', () => {
  it('writes Indian grouping with paise', () => {
    expect(paiseLabel(12345678)).toBe('₹1,23,456.78');
  });
});

// The same fingerprint is pinned in frontend/src/lib/qrPixels.test.ts: both apps draw this exact QR.
const QR_FINGERPRINT = 'b49c1a91ac4024949c4efe7d180388aada6b74b99a2300129d7da3256931a170';

describe('qrModules', () => {
  it('draws the request as the same 37 by 37 QR the web draws', () => {
    const rows = qrModules('upi://pay?pa=meera.test%40okbank&pn=Meera%20Test&am=1250.00&cu=INR');
    expect(rows).toHaveLength(37);
    expect(rows.every((r) => r.length === 37)).toBe(true);
    const text = rows.map((r) => r.map(Number).join('')).join('\n');
    expect(createHash('sha256').update(text).digest('hex')).toBe(QR_FINGERPRINT);
  });
});
