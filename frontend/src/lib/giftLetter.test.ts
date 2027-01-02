import { describe, expect, it } from 'vitest';
import { giftAddressee, giftHeadline } from './giftLetter';

describe('gift letter wording', () => {
  it('spells out every length a gift can have', () => {
    expect(giftHeadline(1)).toBe('One month of Plus, with our thanks.');
    expect(giftHeadline(3)).toBe('Three months of Plus, with our thanks.');
    expect(giftHeadline(12)).toBe('Twelve months of Plus, with our thanks.');
  });

  it('is addressed to the first name, or to nobody', () => {
    expect(giftAddressee('  Asha   Rao ')).toBe('For Asha');
    expect(giftAddressee('   ')).toBeNull();
    expect(giftAddressee(null)).toBeNull();
    // What the server saves as the name when Google or Apple gave none.
    expect(giftAddressee('asha@example.com')).toBeNull();
  });
});
