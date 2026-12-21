import { describe, it, expect } from 'vitest';
import { looksLikeValidIdentifier, normalizeIdentifier } from './identifierPatterns';

describe('looksLikeValidIdentifier', () => {
  it.each(['jane@example.com', '9876543210', '+919876543210'])( // synthetic-ok
    'accepts %s',
    (value) => {
      expect(looksLikeValidIdentifier(value)).toBe(true);
    },
  );

  it.each([
    '123@',            // the reported bug: no "@domain.tld", not a real phone number either
    '123',
    'abc',
    '0876543210',      // synthetic-ok: 10 digits but doesn't start 6-9 -- not a real Indian mobile number
    '+15551234567',    // synthetic-ok: non-Indian number
    '',
    '   ',
  ])('rejects %s', (value) => {
    expect(looksLikeValidIdentifier(value)).toBe(false);
  });

  it('trims surrounding whitespace before checking', () => {
    expect(looksLikeValidIdentifier('  jane@example.com  ')).toBe(true);
  });
});

// A number saved as a trunk call ("0...") or with the country code but no plus ("91...") is how
// many contact lists hold it; the server's sign-in pattern refuses both shapes.
describe('normalizeIdentifier prefixes', () => {
  it.each([
    ['098765 43210', '9876543210'], // synthetic-ok: invented placeholder numbers
    ['09876543210', '9876543210'], // synthetic-ok
    ['91 98765 43210', '9876543210'], // synthetic-ok
    ['919876543210', '9876543210'], // synthetic-ok
    ['+91 98765 43210', '+919876543210'], // synthetic-ok
  ])('sends %s as %s', (typed, sent) => {
    expect(normalizeIdentifier(typed)).toBe(sent);
    expect(looksLikeValidIdentifier(typed)).toBe(true);
  });

  it('keeps an 11-digit number that does not start with 0 as typed', () => {
    expect(normalizeIdentifier('19876543210')).toBe('19876543210'); // synthetic-ok
    expect(looksLikeValidIdentifier('19876543210')).toBe(false); // synthetic-ok
  });
});
