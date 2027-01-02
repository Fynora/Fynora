import {
  DAY_PIECE_SIZE, buildDayPieces, dayHeading, mergePagesById, rowSpokenLabel, rowTitle, softenCapitals,
} from './ledgerRows';
import type { Transaction } from '../types';

function txn(over: Partial<Transaction> = {}): Transaction {
  return {
    id: 't-1', accountId: 'a-1', categoryId: 'c-1', categoryName: 'Food', date: '2026-07-14',
    description: 'Grocery run', merchant: 'grocery run', paymentMethod: 'UPI', amount: -1250, type: 'EXPENSE',
    tags: [], notes: null, reconciliationStatus: 'OK', recurring: false, needsCategoryReview: false,
    pendingBankCorrection: false, categoryManuallySet: false, counterpartyType: 'UNKNOWN',
    international: false, foreignCurrency: null, foreignAmount: null,
    ...over,
  };
}

describe('softenCapitals', () => {
  it.each([
    ['RAHUL SH', 'Rahul Sh'],
    ['IRCTC', 'Irctc'],
    ['CITY POWER DISTRIBUTION L', 'City Power Distribution L'],
    ["DOMINO'S PIZZA", "Domino's Pizza"],
    ['NORTHWIND.CLEARING-CORP', 'Northwind.Clearing-Corp'],
  ])('rewrites all-capital words: %s', (input, expected) => {
    expect(softenCapitals(input)).toBe(expected);
  });

  it.each(['PhonePe', 'McDonald', 'Dinner with college friends', 'a', 'A', '12345', ''])(
    'leaves %j as printed', (input) => {
      expect(softenCapitals(input)).toBe(input);
    });

  it('leaves letters outside A to Z untouched', () => {
    expect(softenCapitals('किराना STORE')).toBe('किराना Store');
  });

  // The owner's follow-up (2026-10-16): payment-rail and banking abbreviations stay in capitals.
  // "Upi to Sample Person" and "Neft Cr" read as typos; every other word keeps the 12 Oct rule.
  it.each([
    ['UPI TO SAMPLE PERSON', 'UPI To Sample Person'],
    ['NEFT CR SAMPLE EMPLOYER', 'NEFT Cr Sample Employer'],
    ['IMPS transfer to own account', 'IMPS transfer to own account'],
    ['RTGS ATM POS EMI ECS NACH GST TDS SIP', 'RTGS ATM POS EMI ECS NACH GST TDS SIP'],
    ['UPI123 PAY', 'UPI123 Pay'],
  ])('keeps banking abbreviations in capitals: %s', (input, expected) => {
    expect(softenCapitals(input)).toBe(expected);
  });

  it('keeps an abbreviation only as a whole word, not inside a longer one', () => {
    expect(softenCapitals('POSTAL ORDER')).toBe('Postal Order');
    expect(softenCapitals('ATMOSPHERE CAFE')).toBe('Atmosphere Cafe');
  });
});

describe('rowTitle', () => {
  // A title built from the server's lower-case merchant label, when its words are not found in
  // the description, is capitalised word by word; the banking terms keep their capitals there too.
  it('keeps banking terms in capitals in a title built from the merchant label', () => {
    expect(rowTitle(txn({ description: 'PAYMENT RECEIVED', merchant: 'upi collect' }))).toBe('UPI Collect');
  });

  it('uses the description when there is no merchant', () => {
    expect(rowTitle(txn({ description: 'NEFT INWARD 0042', merchant: '' }))).toBe('NEFT Inward 0042');
  });

  it('says "Transaction" when there is neither', () => {
    expect(rowTitle(txn({ description: '', merchant: '' }))).toBe('Transaction');
  });

  it('uses a plain description in full when it begins with the merchant', () => {
    expect(rowTitle(txn({ description: 'Dinner with college friends', merchant: 'dinner with college friends' })))
      .toBe('Dinner with college friends');
    // The server keeps four words at most; the title is still the whole description.
    expect(rowTitle(txn({ description: 'Dinner with college friends at home', merchant: 'dinner with college friends' })))
      .toBe('Dinner with college friends at home');
  });

  it('does not treat a longer first word as a match for the merchant', () => {
    // "pay" is not the first word of "Payment to landlord"; the name is not in the description as
    // a word of its own, so the stored merchant is shown.
    expect(rowTitle(txn({ description: 'Payment to landlord', merchant: 'pay' }))).toBe('Pay');
  });

  it('takes the payee from a structured narration exactly as printed, then softens it', () => {
    expect(rowTitle(txn({ description: 'UPI/DR/600000000001/RAHUL SH/YESB/rahulsh@ybl/Payment', merchant: 'rahul sh' })))
      .toBe('Rahul Sh');
    expect(rowTitle(txn({ description: 'UPI/DR/600000000002/StreamBo/HDFC/streambox@hdfc', merchant: 'streambo' })))
      .toBe('StreamBo');
  });

  it('finds a name whose words are separated by punctuation in the narration', () => {
    expect(rowTitle(txn({ description: 'POS 4000XXXX1234 NORTHWIND.CLEARING CORP MUMBAI', merchant: 'northwind clearing corp' })))
      .toBe('Northwind.Clearing Corp');
  });

  it('does not match the merchant inside a longer word', () => {
    expect(rowTitle(txn({ description: 'IMPS/P2A/600000000003/INTERESTING TRADERS', merchant: 'interest' })))
      .toBe('Interest');
  });

  it('shows the stored merchant, capitalised, when it is not in the description', () => {
    expect(rowTitle(txn({ description: 'CREDIT INT PD 01-07-26 TO 30-09-26', merchant: 'interest' }))).toBe('Interest');
    expect(rowTitle(txn({ description: 'UPI/CR/600000000004', merchant: 'meera nair' }))).toBe('Meera Nair');
  });

  it('keeps the capitals of a merchant the person typed, apart from all-capital words', () => {
    expect(rowTitle(txn({ description: 'UPI/CR/600000000005', merchant: 'PhonePe Wallet' }))).toBe('PhonePe Wallet');
  });

  it('uses the merchant when the description is empty', () => {
    expect(rowTitle(txn({ description: '', merchant: 'green basket' }))).toBe('Green Basket');
  });

  it('survives a merchant with pattern characters or only punctuation', () => {
    // The printed stretch ends at the last word, so the full stop after it is not part of the title.
    expect(rowTitle(txn({ description: 'POS A&B (P) LTD. PUNE', merchant: 'A&B (P) Ltd.' }))).toBe('A&B (P) Ltd');
    expect(rowTitle(txn({ description: 'Cash deposit', merchant: '***' }))).toBe('Cash deposit');
    expect(rowTitle(txn({ description: '', merchant: '***' }))).toBe('Transaction');
  });
});

describe('rowSpokenLabel', () => {
  it('starts with the title a sighted person sees and ends with the date', () => {
    const label = rowSpokenLabel(txn({ description: 'UPI/DR/600000000001/RAHUL SH/YESB', merchant: 'rahul sh', counterpartyType: 'PERSON' }), { account: 'HDFC Savings' });
    expect(label).toBe('Rahul Sh, ₹1,250 paid, Food, HDFC Savings, Sent to a person, 14 Jul 2026');
  });

  it("says who a tagged person is to the user (ideas 5)", () => {
    const label = rowSpokenLabel(txn({ merchant: 'sample cook', counterpartyType: 'PERSON', relationship: 'COOK' }));
    expect(label).toContain('Sent to your cook');
  });

  it('says what each mark on the row means', () => {
    const label = rowSpokenLabel(txn({ needsCategoryReview: true, reconciliationStatus: 'DUPLICATE', international: true }));
    expect(label).toBe('Grocery run, ₹1,250 paid, Check category, Matched as a repeat of another transaction, International, Food, 14 Jul 2026');
  });

  it('speaks the instalment mark as its full note, not its two words', () => {
    expect(rowSpokenLabel(txn({ cardInstalment: true }))).toBe(
      'Grocery run, ₹1,250 paid, A monthly instalment on an earlier card purchase. '
        + 'If that purchase is also in Fynora, your spending totals count both the purchase and its instalments., Food, 14 Jul 2026',
    );
  });

  it('says received for money in, and a share that is nothing', () => {
    expect(rowSpokenLabel(txn({ type: 'INCOME', amount: 500 }))).toContain('₹500 received');
    expect(rowSpokenLabel(txn(), { share: 0 })).toContain('Your share ₹0');
  });
});

describe('dayHeading', () => {
  const today = new Date(2026, 9, 12); // 12 Oct 2026, local
  beforeEach(() => { jest.useFakeTimers({ now: today }); });
  afterEach(() => { jest.useRealTimers(); });

  it('says Today and Yesterday', () => {
    expect(dayHeading('2026-10-12', today)).toBe('Today');
    expect(dayHeading('2026-10-11', today)).toBe('Yesterday');
    expect(dayHeading('2026-10-13', today)).toBe('Tuesday, 13 October');
    expect(dayHeading('2026-09-30', new Date(2026, 9, 1))).toBe('Yesterday');
  });

  it('writes the day out, with the year when it is not this one', () => {
    expect(dayHeading('2026-09-30', today)).toBe('Wednesday, 30 September');
    expect(dayHeading('2025-12-31', today)).toBe('Wednesday, 31 December 2025');
  });
});

describe('mergePagesById', () => {
  it('keeps the first copy of a transaction that comes back on two pages', () => {
    const a = txn({ id: 'a' }); const b = txn({ id: 'b' }); const c = txn({ id: 'c' });
    expect(mergePagesById([{ content: [a, b] }, { content: [b, c] }]).map((t) => t.id)).toEqual(['a', 'b', 'c']);
  });

  it('keeps the first position even when the second copy has a different date', () => {
    const first = txn({ id: 'x', date: '2026-07-14' });
    const again = txn({ id: 'x', date: '2026-07-13' });
    const merged = mergePagesById([{ content: [first] }, { content: [again] }]);
    expect(merged).toEqual([first]);
  });

  it('returns an empty list for no pages', () => {
    expect(mergePagesById([])).toEqual([]);
  });
});

describe('buildDayPieces', () => {
  const today = new Date(2026, 9, 12);
  beforeEach(() => { jest.useFakeTimers({ now: today }); });
  afterEach(() => { jest.useRealTimers(); });
  const many = (n: number, date: string) => Array.from({ length: n }, (_, i) => txn({ id: `${date}-${i}`, date, amount: -10 }));

  it('makes one piece per ordinary day, even when a row of it is out of place', () => {
    const pieces = buildDayPieces([txn({ id: 'a', date: '2026-10-12' }), txn({ id: 'c', date: '2026-10-10' }), txn({ id: 'b', date: '2026-10-12' })], today);
    expect(pieces).toHaveLength(2);
    expect(pieces[0]).toMatchObject({ key: '2026-10-12#0', heading: 'Today', first: true, last: true });
    expect(pieces[0].rows.map((t) => t.id)).toEqual(['a', 'b']);
    expect(pieces[1]).toMatchObject({ key: '2026-10-10#0', heading: 'Saturday, 10 October' });
  });

  it('turns Today into Yesterday when the day changes', () => {
    expect(buildDayPieces([txn({ date: '2026-10-12' })], new Date(2026, 9, 13))[0].heading).toBe('Yesterday');
  });

  it('cuts a long day into pieces of 25, with the heading on the first', () => {
    const pieces = buildDayPieces(many(60, '2026-09-01'), today);
    expect(pieces.map((p) => p.rows.length)).toEqual([25, 25, 10]);
    expect(pieces.map((p) => p.heading)).toEqual(['Tuesday, 1 September', null, null]);
    expect(pieces.map((p) => [p.first, p.last])).toEqual([[true, false], [false, false], [false, true]]);
    expect(new Set(pieces.map((p) => p.key)).size).toBe(3);
  });

  it.each([25, 50])('makes no empty piece for a day of exactly %i rows', (n) => {
    const pieces = buildDayPieces(many(n, '2026-09-01'), today);
    expect(pieces).toHaveLength(n / DAY_PIECE_SIZE);
    expect(pieces.at(-1)).toMatchObject({ last: true });
    expect(pieces.every((p) => p.rows.length === DAY_PIECE_SIZE)).toBe(true);
  });

  it('returns no pieces for no transactions', () => {
    expect(buildDayPieces([], today)).toEqual([]);
  });
});

describe('rowTitle: a renamed person (people spec Part 8)', () => {
  it('shows the name the user gave, as typed, not the narration', () => {
    expect(rowTitle({ description: 'UPI/RAHUL KUMAR S/4321', merchant: 'rahul kumar s', personName: 'Rahul' })).toBe('Rahul');
  });

  it('keeps the bank title when no name was given, and ignores a blank one', () => {
    const bank = rowTitle({ description: 'UPI/RAHUL KUMAR S/4321', merchant: 'rahul kumar s' });
    expect(rowTitle({ description: 'UPI/RAHUL KUMAR S/4321', merchant: 'rahul kumar s', personName: null })).toBe(bank);
    expect(rowTitle({ description: 'UPI/RAHUL KUMAR S/4321', merchant: 'rahul kumar s', personName: '  ' })).toBe(bank);
  });
});
