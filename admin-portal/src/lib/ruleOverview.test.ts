import { describe, it, expect } from 'vitest';
import { formatDay, localDay, ruleMentionsName, shareLabel } from './ruleOverview';

describe('ruleMentionsName', () => {
  const texts = [
    { field: 'DESCRIPTION', operator: 'CONTAINS', value: 'swiggy' },
    { field: 'MERCHANT', operator: 'EQUALS', value: 'Zomato' },
    { field: 'DESCRIPTION', operator: 'STARTS_WITH', value: 'big' },
  ];

  it('reads each operator ignoring case and outer spaces', () => {
    expect(ruleMentionsName(texts, '  Swiggy Instamart ')).toBe(true);
    expect(ruleMentionsName(texts, 'ZOMATO')).toBe(true);
    expect(ruleMentionsName(texts, 'Zomato Gold')).toBe(false);
    expect(ruleMentionsName(texts, 'BigBasket')).toBe(true);
    expect(ruleMentionsName(texts, 'The Big Shop')).toBe(false);
  });

  it('matches nothing for a blank name, a blank rule or another operator', () => {
    expect(ruleMentionsName(texts, '  ')).toBe(false);
    expect(ruleMentionsName([{ field: 'DESCRIPTION', operator: 'CONTAINS', value: ' ' }], 'Anything')).toBe(false);
    expect(ruleMentionsName([{ field: 'MERCHANT', operator: 'GT', value: 'a' }], 'Amazon')).toBe(false);
  });
});

describe('shareLabel', () => {
  it('rounds down, shows <1% for a sliver and nothing with nothing to divide', () => {
    expect(shareLabel(40, 200)).toBe('20%');
    expect(shareLabel(199, 1000)).toBe('19%');
    expect(shareLabel(29, 100)).toBe('29%');
    expect(shareLabel(1, 1000)).toBe('<1%');
    expect(shareLabel(0, 10)).toBe('0%');
    expect(shareLabel(0, 0)).toBeNull();
  });
});

describe('localDay', () => {
  it('gives the local calendar day, not the UTC one', () => {
    expect(localDay(new Date(2026, 10, 26, 0, 30).toISOString())).toBe('2026-11-26');
    expect(localDay(new Date(2026, 10, 25, 23, 59).toISOString())).toBe('2026-11-25');
  });
});

describe('formatDay', () => {
  it('writes the calendar day without moving it', () => {
    expect(formatDay('2026-11-26')).toBe('26 Nov 2026');
    expect(formatDay('2027-01-01')).toBe('1 Jan 2027');
  });
});
