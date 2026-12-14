import { describe, it, expect } from 'vitest';
import type { OpenItem } from '../api/endpoints';
import { greetingName, summaryRupees, summaryText, tripSummaryText, type TripScope } from './personSummary';

// Every name, id and amount here is invented.
const PAY = 'upi://pay?pa=me@okbank&pn=Me&am=1200.00&cu=INR';

function item(date: string, left: number, original: number, kind: OpenItem['kind'], note: string | null = null): OpenItem {
  return { date, left, original, kind, note };
}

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

describe('tripSummaryText (Part 16)', () => {
  const trip: TripScope = { name: 'Sample Goa trip', billIds: new Set(['t-hotel']), otherBillIds: new Set(['ob-cab']) };
  const nov: OpenItem = { date: '2026-11-20', left: 500, original: 500, kind: 'LENT', note: 'Sample lunch', txnId: 't-nov' };
  const hotel: OpenItem = { date: '2026-12-05', left: 2000, original: 2000, kind: 'LENT', note: 'Sample hotel', txnId: 't-hotel' };
  const who = { label: 'Priya Sample', bankLabel: null };

  it("lists only the trip's lines, then both totals", () => {
    expect(tripSummaryText({ ...who, owedToUser: 2500, openItems: [nov, hotel] }, trip, 'upi://pay?pa=x')).toBe(
      "Hi Priya, here's what's open between us from Sample Goa trip: ₹2,000 Sample hotel on 5 Dec. ₹2,000 for the trip, ₹2,500 in all.\nPay here: upi://pay?pa=x",
    );
  });

  it('part-paid trip item reads as what is left', () => {
    expect(tripSummaryText({ ...who, owedToUser: 500, openItems: [{ ...hotel, left: 500 }] }, trip, null)).toBe(
      "Hi Priya, here's what's open between us from Sample Goa trip: ₹500 left of ₹2,000 Sample hotel on 5 Dec.",
    );
  });

  it("what the user owes, from a friend's bill, no link", () => {
    const cab: OpenItem = { date: '2026-12-06', left: 300, original: 300, kind: 'BORROWED', note: 'Sample cab', txnId: null, otherBillId: 'ob-cab' };
    expect(tripSummaryText({ ...who, owedToUser: -300, openItems: [cab] }, trip, 'upi://pay?pa=x')).toBe(
      "Hi Priya, here's what I owe you from Sample Goa trip: ₹300 Sample cab on 6 Dec.",
    );
  });

  it('no trip item open falls back to the person summary', () => {
    const p = { ...who, owedToUser: 500, openItems: [nov] };
    expect(tripSummaryText(p, trip, null)).toBe(summaryText(p, null));
  });

  it('settled says nothing', () => {
    expect(tripSummaryText({ ...who, owedToUser: 0, openItems: [] }, trip, null)).toBeNull();
  });
});
