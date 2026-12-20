import { describe, expect, it } from 'vitest';
import { sanitizeLocalPhoneNumber, sanitizePastedPhoneNumber } from './localPhoneNumber';

const LOCAL = '9876543210'; // synthetic-ok: invented test number

describe('sanitizeLocalPhoneNumber', () => {
  it('keeps digits only, ten at most', () => {
    expect(sanitizeLocalPhoneNumber('98765 43210 99')).toBe(LOCAL); // synthetic-ok
  });
});

describe('sanitizePastedPhoneNumber', () => {
  it.each(['+91 98765 43210', '+91-98765-43210', '919876543210', LOCAL])('reads %s as the same number', (raw) => { // synthetic-ok
    expect(sanitizePastedPhoneNumber(raw)).toBe(LOCAL);
  });

  it('keeps a ten-digit number that itself starts with 91', () => {
    expect(sanitizePastedPhoneNumber('9198765432')).toBe('9198765432'); // synthetic-ok
  });
});
