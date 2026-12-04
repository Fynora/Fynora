import { describe, expect, it } from 'vitest';
import { amountText, readShareAmount } from './shareAmount';

describe('readShareAmount', () => {
  it('reads rupees up to the most that fits', () => {
    expect(readShareAmount('600', 1000)).toEqual({ ok: true, amount: 600 });
    expect(readShareAmount(' 1,000 ', 1000)).toEqual({ ok: true, amount: 1000 });
    expect(readShareAmount('0.01', 1000)).toEqual({ ok: true, amount: 0.01 });
    expect(readShareAmount('999.99', 1000)).toEqual({ ok: true, amount: 999.99 });
  });

  it('refuses more than fits, by a paisa', () => {
    expect(readShareAmount('1000.01', 1000)).toEqual({ ok: false, message: 'At most ₹1,000 fits.' });
    // Exact, not rounded: "₹1,000" would invite a figure that is refused.
    expect(readShareAmount('1000', 999.5)).toEqual({ ok: false, message: 'At most ₹999.50 fits.' });
  });

  it('reads commas only as digit grouping, never as the decimal point', () => {
    expect(readShareAmount('1,00,000', 200000)).toEqual({ ok: true, amount: 100000 });
    expect(readShareAmount('100,000.25', 200000)).toEqual({ ok: true, amount: 100000.25 });
    // A keypad that types "," for the point: 12,50 must not become 1,250.
    for (const text of ['12,50', '1,2', ',500', '500,']) {
      expect(readShareAmount(text, 200000)).toEqual({ ok: false, message: 'Enter an amount, like 500.' });
    }
  });

  it('refuses empty, zero, letters and three decimals', () => {
    for (const text of ['', '   ', '0', '0.00', 'abc', '12.345', '-5', '1e3']) {
      expect(readShareAmount(text, 1000)).toEqual({ ok: false, message: 'Enter an amount, like 500.' });
    }
  });
});

describe('amountText', () => {
  it('writes whole rupees bare and paise with two decimals', () => {
    expect(amountText(1000)).toBe('1000');
    expect(amountText(1000.5)).toBe('1000.50');
    expect(amountText(0.1 + 0.2)).toBe('0.30');
  });
});
