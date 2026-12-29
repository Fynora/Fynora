import { aGroup, aStatement, aTransaction } from '../test/statementData';
import { deleteLines, fullName, importAgainBlocked, matches, money, moneyInOut, newestFirst, orderedGroups, returningWith, rowLabel, rowName } from './statementRows';

const named = aStatement('s1', '2026-08-01', '2026-08-31', {
  fileName: 'stmt_download_7.pdf', displayTitle: 'HDFC Savings ••4821', displaySubtitle: 'Aug 2026 statement',
});
const group = aGroup('a', 'HDFC Savings', [named]);

describe('names', () => {
  it('uses the month inside its account, and the account with it elsewhere', () => {
    expect(rowName(named)).toBe('Aug 2026 statement');
    expect(fullName(named, group)).toBe('HDFC Savings, Aug 2026 statement');
  });
  it('leaves "Replaced" to the label', () => {
    expect(rowName({ ...named, displaySubtitle: 'Aug 2026 statement · Replaced' })).toBe('Aug 2026 statement');
  });
  it('falls back to the uploaded name', () => {
    const plain = aStatement('s2', null, null);
    expect(rowName(plain)).toBe('s2.pdf');
    expect(fullName(plain, group)).toBe('HDFC Savings, s2.pdf');
  });
});

describe('the one label', () => {
  it('is the first that applies', () => {
    expect(rowLabel(named)).toBeNull();
    expect(rowLabel({ ...named, duplicateCount: 1 })).toBe('1 possible duplicate');
    expect(rowLabel({ ...named, duplicateCount: 2 })).toBe('2 possible duplicates');
    expect(rowLabel({ ...named, duplicateCount: 2, latestMonthOnly: true })).toBe('Latest month only');
    expect(rowLabel({ ...named, latestMonthOnly: false })).toBeNull();
    expect(rowLabel({ ...named, duplicateCount: 2, latestMonthOnly: true, sameFileAs: 'x' })).toBe('Imported again');
    expect(rowLabel({ ...named, duplicateCount: 2, sameFileAs: 'x', supersededBy: 'y' })).toBe('Replaced, not counted');
  });
});

describe('search', () => {
  it.each(['aug 2026', 'August', 'hdfc aug', 'AUG  hdfc', '4821', 'download_7', '2026', ' ', 'august 2026'])('finds it by "%s"', (q) => {
    expect(matches(named, group, q)).toBe(true);
  });
  it.each(['aug 2025', 'sep 2026', 'sbi', 'hdfc sep'])('does not find it by "%s"', (q) => {
    expect(matches(named, group, q)).toBe(false);
  });
  it('finds a 16 July to 15 August period by both months', () => {
    const card = aStatement('c', '2026-07-16', '2026-08-15');
    expect(matches(card, group, 'jul 2026')).toBe(true);
    expect(matches(card, group, 'aug 2026')).toBe(true);
    expect(matches(card, group, 'jun 2026')).toBe(false);
  });
  it('keeps a month with its own year when the period crosses one', () => {
    const over = aStatement('c', '2025-12-16', '2026-01-15');
    expect(matches(over, group, 'dec 2025')).toBe(true);
    expect(matches(over, group, 'jan 2026')).toBe(true);
    expect(matches(over, group, 'jan 2025')).toBe(false);
    expect(matches(over, group, 'dec 2026')).toBe(false);
  });
  it('uses the dates of its transactions when the file prints none', () => {
    const csv = aStatement('csv', null, null);
    expect(matches(csv, group, 'mar 2026')).toBe(false);
    expect(matches(csv, group, 'mar 2026', { start: '2026-03-04', end: '2026-03-28' })).toBe(true);
  });
});

describe('order', () => {
  const ids = (list: { id: string }[]) => list.map((s) => s.id);
  it('is by last day, then import', () => {
    expect(ids(newestFirst([
      aStatement('jan', '2026-01-01', '2026-01-31'), aStatement('mar', '2026-03-01', '2026-03-31'), aStatement('feb', '2026-02-01', '2026-02-28'),
    ]))).toEqual(['mar', 'feb', 'jan']);
    expect(ids(newestFirst([
      aStatement('first', '2026-01-01', '2026-01-31', { importedAt: '2026-02-01T00:00:00Z' }),
      aStatement('again', '2026-01-01', '2026-01-31', { importedAt: '2026-05-01T00:00:00Z' }),
    ]))).toEqual(['again', 'first']);
  });
  it('uses the import day when there are no dates, unless its transactions give them', () => {
    const csv = aStatement('csv', null, null, { importedAt: '2026-02-10T00:00:00Z' });
    const list = [aStatement('mar', '2026-03-01', '2026-03-31'), csv, aStatement('jan', '2026-01-01', '2026-01-31')];
    expect(ids(newestFirst(list))).toEqual(['mar', 'csv', 'jan']);
    expect(ids(newestFirst(list, () => ({ start: '2026-05-01', end: '2026-05-20' })))).toEqual(['csv', 'mar', 'jan']);
  });
  it('puts a replaced one after its replacement, down a chain, and never loses one', () => {
    expect(ids(newestFirst([
      aStatement('a', '2026-07-01', '2026-07-31', { supersededBy: 'b', importedAt: '2026-09-09T00:00:00Z' }),
      aStatement('b', '2026-07-01', '2026-07-31', { supersededBy: 'c' }),
      aStatement('aug', '2026-08-01', '2026-08-31'),
      aStatement('c', '2026-07-01', '2026-07-31'),
      aStatement('lost', '2026-06-01', '2026-06-30', { supersededBy: 'gone' }),
    ]))).toEqual(['aug', 'c', 'b', 'a', 'lost']);
    expect(ids(newestFirst([
      aStatement('x', '2026-07-01', '2026-07-31', { supersededBy: 'y' }), aStatement('y', '2026-07-01', '2026-07-31', { supersededBy: 'x' }),
    ])).sort()).toEqual(['x', 'y']);
  });
  it('puts deleted accounts last and keeps the rest as sent', () => {
    const g = (id: string, deleted = false) => aGroup(id, id, [], { deleted });
    expect(orderedGroups([g('gone', true), g('b'), g('a')]).map((x) => x.accountId)).toEqual(['b', 'a', 'gone']);
  });
});

describe('sums', () => {
  it('adds in paise and leaves duplicates out', () => {
    expect(moneyInOut([
      aTransaction('1', '2026-08-01', 0.1), aTransaction('2', '2026-08-01', 0.2),
      aTransaction('3', '2026-08-02', 500, 'INCOME'), aTransaction('4', '2026-08-02', 99, 'EXPENSE', { reconciliationStatus: 'DUPLICATE' }),
    ])).toEqual({ out: 0.3, in: 500 });
    expect(moneyInOut([])).toEqual({ out: 0, in: 0 });
  });
});

it('writes money to the paisa', () => {
  expect(money(123456.5)).toBe('₹1,23,456.50');
  expect(money(-20)).toBe('-₹20.00');
  expect(money(0)).toBe('₹0.00');
});

describe('import again', () => {
  it('says why not', () => {
    expect(importAgainBlocked(named, group)).toBeNull();
    expect(importAgainBlocked(named, { ...group, deleted: true })).toBe("You can't import this again because its account was deleted.");
    expect(importAgainBlocked(named, { ...group, primarySource: 'ACCOUNT_AGGREGATOR' })).toBe("You can't import into an account that uses Bank Sync.");
    expect(importAgainBlocked({ ...named, supersededBy: 'x' }, group)).toBe('A newer statement replaced this one. Import that one again instead.');
  });
});

describe('what a delete does', () => {
  const plain = aStatement('plain', '2026-06-01', '2026-06-30');
  const replaced = aStatement('old', '2026-07-01', '2026-07-31', { supersededBy: 'new' });
  const replacement = aStatement('new', '2026-07-01', '2026-07-31');
  const all = [plain, replaced, replacement];

  it('says how many transactions go', () => {
    expect(deleteLines(plain, all, 39)).toEqual({
      main: 'This deletes the statement and the 39 transactions it added. Your account balance may change. Your other transactions stay.', comesBack: null,
    });
    expect(deleteLines(plain, all, 1).main).toContain('the 1 transaction it added');
    expect(deleteLines(plain, all, 0).main).toBe('This deletes the statement. It has no transactions now. Your account balance may change.');
    expect(deleteLines(plain, all, null).main).toBe(
      'This deletes the statement and the transactions it added. Your account balance may change. Your other transactions stay.');
  });

  it('says a replaced copy changes no balance', () => {
    expect(deleteLines(replaced, all, 37)).toEqual({
      main: "This deletes the replaced copy and its 37 transactions. They aren't counted now, so your balance stays the same.", comesBack: null,
    });
    expect(deleteLines(replaced, all, 1).main).toBe(
      "This deletes the replaced copy and its 1 transaction. It isn't counted now, so your balance stays the same.");
    expect(deleteLines(replaced, all, 0).main).toBe("This deletes the replaced copy. It isn't counted now, so your balance stays the same.");
    expect(deleteLines(replaced, all, null).main).toBe(
      "This deletes the replaced copy and its transactions. They aren't counted now, so your balance stays the same.");
  });

  it('says the earlier copy comes back', () => {
    expect(deleteLines(replacement, all, 39, 37).comesBack).toBe('The earlier copy comes back. Its 37 transactions will count again.');
    expect(deleteLines(replacement, all, 39, 1).comesBack).toBe('The earlier copy comes back. Its 1 transaction will count again.');
    expect(deleteLines(replacement, all, 39, 0).comesBack).toBe('The earlier copy comes back.');
    expect(deleteLines(replacement, all, 39).comesBack).toBe('The earlier copy comes back. Its transactions will count again.');
  });

  it('says so for two earlier copies', () => {
    const two = [...all, aStatement('old2', '2026-07-01', '2026-07-15', { supersededBy: 'new' })];
    expect(deleteLines(replacement, two, 39, 50).comesBack).toBe('The 2 earlier copies come back. Their 50 transactions will count again.');
  });

  it('brings nothing back from the middle of a chain', () => {
    const middle = { ...replacement, supersededBy: 'newest' };
    expect(deleteLines(middle, [replaced, middle, aStatement('newest', '2026-07-01', '2026-07-31')], 39, 37).comesBack).toBeNull();
    expect(returningWith(middle, [replaced, middle])).toEqual([]);
    expect(returningWith(replacement, [replaced, replacement])).toEqual([replaced]);
  });
});

it('works with a server that does not send the newer fields', () => {
  const { supersededBy: _r, sameFileAs: _f, latestMonthOnly: _m, totalAmountDue: _t, paymentDueDate: _d, ...old } = aStatement('s1', '2026-08-01', '2026-08-31');
  const g = aGroup('a', 'HDFC Savings', [old]);
  expect(rowLabel(old)).toBeNull();
  expect(importAgainBlocked(old, g)).toBeNull();
  expect(newestFirst([old])).toEqual([old]);
  expect(returningWith(old, [old])).toEqual([]);
  expect(deleteLines(old, [old], 12).main).toContain('12 transactions it added');
});
