import { describe, it, expect } from 'vitest';
import type { OpenItem } from '../api/endpoints';
import { askMessage, greetingName, summaryRupees, summaryText } from './personSummary';

// Every name, id and amount here is invented.
const PAY = 'upi://pay?pa=me@okbank&pn=Me&am=1200.00&cu=INR';

function item(date: string, left: number, original: number, kind: OpenItem['kind'], note: string | null = null): OpenItem {
  return { date, left, original, kind, note };
}

describe('askMessage', () => {
  it('says what is open and gives the link, with paise only when there are some', () => {
    expect(askMessage('upi://x', 21433)).toBe('Hi, a reminder that ₹21,433 is still open between us. Pay here: upi://x');
    expect(askMessage('upi://x', 1234.5)).toBe('Hi, a reminder that ₹1,234.50 is still open between us. Pay here: upi://x');
  });
});

describe('summaryText (people Part 10)', () => {
  it('writes to the friend what they owe, part-paid items as what is left, with the pay link', () => {
    const text = summaryText({
      label: 'Rahul', bankLabel: 'RAHUL K SHARMA', owedToUser: 1200,
      openItems: [item('2026-11-02', 700, 1000, 'LENT', 'dinner'), item('2026-11-09', 500, 500, 'LENT', 'cab')],
    }, PAY);
    expect(text).toBe(
      "Hi Rahul, here's what's open between us: ₹700 left of ₹1,000 dinner on 2 Nov, ₹500 cab on 9 Nov. ₹1,200 in all.\n"
      + `Pay here: ${PAY}`,
    );
  });

  it('leaves the pay link out when there is none to give', () => {
    const text = summaryText({
      label: 'Rahul', bankLabel: 'RAHUL K SHARMA', owedToUser: 1000,
      openItems: [item('2026-11-02', 1000, 1000, 'LENT')],
    }, null);
    expect(text).toBe("Hi Rahul, here's what's open between us: ₹1,000 on 2 Nov.");
  });

  it('says what the user owes, with no pay link even when one is given', () => {
    const text = summaryText({
      label: 'Rahul', bankLabel: 'RAHUL K SHARMA', owedToUser: -800,
      openItems: [item('2026-11-04', 800, 800, 'BORROWED')],
    }, PAY);
    expect(text).toBe("Hi Rahul, here's what I owe you: ₹800 borrowed on 4 Nov.");
  });

  it('says an overpayment is the extra, never "left of" the whole payment', () => {
    expect(summaryText({
      label: 'Rahul', bankLabel: 'X', owedToUser: -300, openItems: [item('2026-09-25', 300, 800, 'PAID_BACK')],
    }, null)).toBe("Hi Rahul, here's what I owe you: ₹300 extra you sent on 25 Sep.");
    expect(summaryText({
      label: 'Rahul', bankLabel: 'X', owedToUser: 200, openItems: [item('2026-10-05', 200, 500, 'REPAID')],
    }, null)).toBe("Hi Rahul, here's what's open between us: ₹200 extra I sent on 5 Oct.");
  });

  it("the user's own note wins over the kind's word", () => {
    expect(summaryText({
      label: 'Rahul', bankLabel: 'X', owedToUser: -800, openItems: [item('2026-11-04', 800, 800, 'BORROWED', 'rent share')],
    }, null)).toBe("Hi Rahul, here's what I owe you: ₹800 rent share on 4 Nov.");
  });

  it('a debt partly closed by a later loan reads as what is left of it', () => {
    expect(summaryText({
      label: 'Rahul', bankLabel: 'X', owedToUser: -300, openItems: [item('2026-11-04', 300, 800, 'BORROWED')],
    }, null)).toBe("Hi Rahul, here's what I owe you: ₹300 left of ₹800 borrowed on 4 Nov.");
  });

  it('a total with paise keeps them, and the items add up to it', () => {
    expect(summaryText({
      label: 'Rahul', bankLabel: 'X', owedToUser: 1000.5,
      openItems: [item('2026-11-02', 500.25, 500.25, 'LENT'), item('2026-11-03', 500.25, 600, 'LENT')],
    }, null)).toBe("Hi Rahul, here's what's open between us: ₹500.25 on 2 Nov, ₹500.25 left of ₹600 on 3 Nov. ₹1,000.50 in all.");
  });

  it('keeps paise when there are any', () => {
    expect(summaryRupees(1000)).toBe('₹1,000');
    expect(summaryRupees(700.5)).toBe('₹700.50');
    expect(summaryRupees(123456.07)).toBe('₹1,23,456.07');
  });

  it('is null with nothing open to say (an older server, or settled)', () => {
    expect(summaryText({ label: 'Rahul', bankLabel: null, owedToUser: 500 }, null)).toBeNull();
    expect(summaryText({ label: 'Rahul', bankLabel: null, owedToUser: 500, openItems: [] }, null)).toBeNull();
    expect(summaryText({ label: 'Rahul', bankLabel: null, owedToUser: 0, openItems: [item('2026-11-02', 5, 5, 'LENT')] }, null)).toBeNull();
  });
});

describe('greetingName', () => {
  it('uses the name the user gave as it is', () => {
    expect(greetingName('rahul bhai', 'RAHUL K SHARMA')).toBe('rahul bhai');
  });
  it("takes the first word of the bank's name, in its own case only when it was all capitals", () => {
    expect(greetingName('RAHUL K SHARMA', null)).toBe('Rahul');
    expect(greetingName('Priya Nair', null)).toBe('Priya');
  });
  it("says no name when the bank's is no name at all", () => {
    expect(greetingName('Unknown', null)).toBeNull();
    expect(greetingName('100000000001', null)).toBeNull();
    expect(greetingName('  ', null)).toBeNull();
  });
  it('greets without a name then', () => {
    expect(summaryText({ label: 'Unknown', bankLabel: null, owedToUser: 100, openItems: [item('2026-11-02', 100, 100, 'LENT')] }, null))
      .toBe("Hi, here's what's open between us: ₹100 on 2 Nov.");
  });
});
