import { describe, it, expect } from 'vitest';
import type { ExpectedPart, ExpectedShare, SplitPart } from '../api/endpoints';
import {
  UPI_ID, dayMonth, daysBetween, latestDueDate, expectedPartsDue, expectedSharesIn, reimbursementLine, serverMessage, upiRequestUrl,
  waitingReimbursementsDue, withPeople,
} from './people';

// Every name, id and amount here is invented.

describe('withPeople', () => {
  it('splits balances into owed to you and you owe, largest first, never a family person or a zero', () => {
    const { owedToYou, youOwe } = withPeople([
      { personKey: 'a', label: 'A', owedToUser: 500, since: '2026-09-03', family: false },
      { personKey: 'b', label: 'B', owedToUser: 1200, since: '2026-09-10', family: false },
      { personKey: 'c', label: 'C', owedToUser: -800, since: '2026-09-12', family: false },
      { personKey: 'd', label: 'D', owedToUser: 3000, since: '2026-09-01', family: true },
      { personKey: 'e', label: 'E', owedToUser: 0, since: null, family: false },
    ]);
    expect(owedToYou.map((p) => p.personKey)).toEqual(['b', 'a']);
    expect(youOwe.map((p) => p.personKey)).toEqual(['c']);
  });
});

describe('expectedSharesIn', () => {
  const share = (overrides: Partial<ExpectedShare> = {}): ExpectedShare => ({
    personKey: 'vpa:flatmate.a', label: 'Flatmate A', usualAmount: 9000, usualDay: 4, late: false, ruleId: 'r1',
    ...overrides,
  });

  it('says whose share, around which day, and marks one already late', () => {
    expect(expectedSharesIn([share(), share({ ruleId: 'r2', label: 'Flatmate B', usualDay: 21, late: true })])).toEqual([
      { key: 'r1', title: "Flatmate A's share", when: 'around the 4th', amount: 9000, late: false },
      { key: 'r2', title: "Flatmate B's share", when: 'late, usually around the 21st', amount: 9000, late: true },
    ]);
  });

  it('names the day with its English ending', () => {
    const when = (day: number) => expectedSharesIn([share({ usualDay: day })])[0].when;
    expect([1, 2, 3, 11, 12, 13, 22, 23, 30].map(when)).toEqual([
      'around the 1st', 'around the 2nd', 'around the 3rd', 'around the 11th', 'around the 12th',
      'around the 13th', 'around the 22nd', 'around the 23rd', 'around the 30th',
    ]);
  });
});

describe('dates', () => {
  it('writes a day and a short month, September as Sep', () => {
    expect(dayMonth('2026-10-04')).toBe('4 Oct');
    expect(dayMonth('2026-09-20')).toBe('20 Sep');
  });

  it('counts whole days between two dates', () => {
    expect(daysBetween('2026-10-06', '2026-12-05')).toBe(60);
    expect(daysBetween('2026-10-06', '2026-10-06')).toBe(0);
  });
});

describe('the UPI request', () => {
  // NPCI UPI Linking Specification 1.6: pa and pn (the payee's name) are mandatory.
  it('asks for the amount owed, to the user\'s own UPI id and name, in rupees', () => {
    expect(upiRequestUrl('user.sample@okbank', 'Sample User', 500))
      .toBe('upi://pay?pa=user.sample@okbank&pn=Sample%20User&am=500.00&cu=INR');
    expect(upiRequestUrl('user.sample@okbank', 'Sample User', 1234.5))
      .toBe('upi://pay?pa=user.sample@okbank&pn=Sample%20User&am=1234.50&cu=INR');
  });

  it('names the payee by the UPI handle when the account has no name', () => {
    expect(upiRequestUrl('user.sample@okbank', null, 500)).toBe('upi://pay?pa=user.sample@okbank&pn=user.sample&am=500.00&cu=INR');
    expect(upiRequestUrl('user.sample@okbank', '  ', 500)).toBe('upi://pay?pa=user.sample@okbank&pn=user.sample&am=500.00&cu=INR');
  });

  it('keeps a name\'s own characters from changing the request', () => {
    expect(upiRequestUrl('user.sample@okbank', 'A&B=C', 500)).toBe('upi://pay?pa=user.sample@okbank&pn=A%26B%3DC&am=500.00&cu=INR');
  });

  it('keeps only name@bank, the same rule the server applies', () => {
    expect(UPI_ID.test('user.sample@okbank')).toBe(true);
    expect(UPI_ID.test('user@bank&am=1')).toBe(false);
    expect(UPI_ID.test('not an id')).toBe(false);
  });
});

describe('serverMessage', () => {
  it('says what the server said when it refused, else the fallback', () => {
    const refused = { response: { status: 422, data: { message: 'Nothing is owed here.' } } };
    expect(serverMessage(refused, 'Try again.')).toBe('Nothing is owed here.');
    expect(serverMessage(new Error('offline'), 'Try again.')).toBe('Try again.');
    expect(serverMessage({ response: { status: 500, data: {} } }, 'Try again.')).toBe('Try again.');
  });
});

describe('expectedPartsDue', () => {
  const due = (overrides: Partial<ExpectedPart> = {}): ExpectedPart => ({
    partId: 'p1', billId: 'b1', personKey: 'vpa:flatmate.a', label: 'Flatmate A', billLabel: 'Rent', left: 4500,
    billDate: '2026-11-05', late: false, ...overrides,
  });

  it('names whose part of which bill, and says late once the server does', () => {
    expect(expectedPartsDue([due(), due({ partId: 'p2', late: true, billLabel: null })])).toEqual([
      { key: 'p1', title: "Flatmate A's part of Rent", when: 'due since 5 Nov', amount: 4500, late: false },
      { key: 'p2', title: "Flatmate A's part of a bill", when: 'late, due since 5 Nov', amount: 4500, late: true },
    ]);
  });
});

describe('office reimbursements (Part 12)', () => {
  const part = (overrides: Partial<SplitPart> = {}): SplitPart => ({
    partId: 'p-e', personKey: 'name:qzx tech', label: 'Qzx Tech', amount: 2400, parts: 1, counted: 2400, paid: 0, left: 2400,
    letGo: false, payments: [], cashOnPersonPage: 0, letGoOnPersonPage: 0, ...overrides,
  });

  it('says where the bill stands', () => {
    expect(reimbursementLine(part())).toBe('Reimbursable · waiting ₹2,400');
    expect(reimbursementLine(part({ paid: 1000, left: 1400 }))).toBe('Reimbursable · waiting ₹1,400');
    expect(reimbursementLine(part({ paid: 2400, left: 0 }))).toBe('Reimbursed ₹2,400');
    expect(reimbursementLine(part({ letGo: true, counted: 0, left: 0 }))).toBe('Not reimbursed');
    expect(reimbursementLine(part({ letGo: true, paid: 1000, counted: 1000, left: 0 }))).toBe('Reimbursed ₹1,000 · rest not reimbursed');
  });

  it('lists what is waiting under Expected in', () => {
    expect(waitingReimbursementsDue([{
      partId: 'p-e', billId: 'b-1', employerLabel: 'Qzx Tech', billLabel: 'Travel', left: 2400, billDate: '2026-11-04',
    }])).toEqual([{ key: 'p-e', title: 'Reimbursement from Qzx Tech', when: 'Travel, 4 Nov', amount: 2400, late: false }]);
    expect(waitingReimbursementsDue([{
      partId: 'p-f', billId: 'b-2', employerLabel: 'Qzx Tech', billLabel: null, left: 500, billDate: '2026-11-06',
    }])[0].when).toBe('a bill, 6 Nov');
  });
});

describe('latestDueDate (Part 13)', () => {
  it('is the same day ten years on', () => {
    expect(latestDueDate('2026-12-06')).toBe('2036-12-06');
  });
  it('is 28 Feb ten years on from 29 Feb, as the server counts it', () => {
    expect(latestDueDate('2028-02-29')).toBe('2038-02-28');
  });
});
