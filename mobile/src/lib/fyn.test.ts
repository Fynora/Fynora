import type { FynTyped } from '../api/endpoints';
import { BUDGETS, card, cardRow, NOVEMBER, RENT } from '../test/fynData';
import { asOfLine, BUDGETS_QUESTION, columnsOf, groupChats, isKnownShape, linesOf, questionsAt, spendingIn, typedLine } from './fyn';

describe('the first question fits the page Fyn was opened from', () => {
  const ready = [NOVEMBER, RENT, BUDGETS];
  const texts = (...a: Parameters<typeof questionsAt>) => questionsAt(...a).map((q) => q.text);
  it('Home: its month, once', () => {
    expect(questionsAt({ screen: 'home', month: '2026-11' }, ready)).toEqual(ready);
    expect(texts({ screen: 'home', month: '2026-10' }, ready)).toEqual(['How much did I spend in October 2026?', ...ready.map((q) => q.text)]);
  });
  it('Transactions: the largest category', () => {
    expect(questionsAt({ screen: 'transactions' }, ready)).toEqual([RENT, NOVEMBER, BUDGETS]);
    expect(questionsAt({ screen: 'transactions' }, [NOVEMBER, BUDGETS])).toEqual([NOVEMBER, BUDGETS]);
  });
  it("Insights: its month beside the one before, in the server's words", () => {
    expect(questionsAt({ screen: 'insights', month: '2026-11' }, ready)).toEqual([
      { text: 'How much did I spend from October to November 2026?', lookup: 'SPENDING', categories: [], from: '2026-10', to: '2026-11' }, ...ready]);
    expect(questionsAt({ screen: 'insights', month: '2026-01' }, [])[0]).toMatchObject(
      { text: 'How much did I spend from December 2025 to January 2026?', from: '2025-12', to: '2026-01' });
  });
  it('from the + menu, the month the server reports on; with nothing spent, no question of its own', () => {
    expect(texts({ screen: 'insights' }, ready)[0]).toBe('How much did I spend from October to November 2026?');
    expect(questionsAt({ screen: 'insights' }, [BUDGETS])).toEqual([BUDGETS]);
    expect(questionsAt({ screen: 'home' }, [BUDGETS])).toEqual([BUDGETS]);
  });
  it('is the usual order from anywhere else', () => { expect(questionsAt(undefined, ready)).toBe(ready); });
});

describe('questions the app asks about what is on screen', () => {
  it("uses the server's own words", () => {
    expect(spendingIn('2026-11')).toEqual(
      { text: 'How much did I spend in November 2026?', lookup: 'SPENDING', categories: [], from: '2026-11', to: '2026-11' });
    expect(spendingIn('2026-01', 'Food & Dining')).toMatchObject(
      { text: 'How much went to Food & Dining in January 2026?', categories: ['Food & Dining'] });
    expect(BUDGETS_QUESTION).toMatchObject({ text: 'Am I over any budget?', lookup: 'BUDGETS', categories: [], from: null, to: null });
  });
});

describe('typedLine', () => {
  const typed = (state: FynTyped['state'], left: number | null = null, limit: number | null = null) => typedLine({ state, left, limit });
  it('says how many questions are left, and that a tap costs none', () => {
    expect(typed('READY', 2, 3)).toBe('2 of 3 free questions left today. Questions you tap are free.');
    expect(typed('READY', 0, 3)).toBe('0 of 3 free questions left today. Questions you tap are free.');
  });
  it('says nothing about a limit on a plan without one', () => {
    expect(typed('READY')).toBe('Figures come from your statements. This is not financial advice.');
  });
  it('says why nothing can be typed, and what still works', () => {
    expect(typed('LIMIT_REACHED', 0, 3)).toBe("You've used your 3 free questions for now. Questions you tap are always free.");
    expect(typed('AI_OFF')).toBe('Turn on AI features to type your own questions.');
    expect(typed('UNAVAILABLE')).toBe("You can't type questions right now. You can still tap one.");
    expect(typed('TRY_LATER')).toBe("Fyn couldn't answer your last typed questions. Try again later. You can still tap a question.");
  });
  it('treats a state it does not know as not available', () => {
    expect(typed('SOMETHING_NEW' as FynTyped['state'])).toBe("You can't type questions right now. You can still tap one.");
  });
});

describe('groupChats', () => {
  const chat = (id: string, updatedAt: string) => ({ id, title: id, updatedAt });
  it('puts chats under today, this week and their month', () => {
    const now = new Date(2026, 11, 25, 10, 0);
    const at = (y: number, m: number, d: number, h = 9) => new Date(y, m - 1, d, h).toISOString();
    const groups = groupChats([
      chat('now', at(2026, 12, 25)), chat('midnight', at(2026, 12, 25, 0)), chat('yesterday', at(2026, 12, 24, 23)), chat('six days', at(2026, 12, 19)),
      chat('seven days', at(2026, 12, 18, 23)), chat('november', at(2026, 11, 30)), chat('last year', at(2025, 11, 30)),
    ], now);
    expect(groups.map((g) => [g.label, g.chats.map((c) => c.id)])).toEqual([
      ['Today', ['now', 'midnight']], ['This week', ['yesterday', 'six days']], ['December', ['seven days']], ['November', ['november']],
      ['November 2025', ['last year']],
    ]);
  });
  it('is empty with no chats', () => expect(groupChats([], new Date())).toEqual([]));
});

describe('linesOf', () => {
  it('draws spending in red, money that came back in green, and bars against the largest', () => {
    expect(linesOf(card())).toEqual([
      { label: 'Rent', words: '1 payment', amount: '₹18,000', tone: 'out', bar: 100, partial: false, over: false },
      { label: 'Food & Dining', words: '21 payments', amount: '₹9,650', tone: 'out', bar: (9650 / 18000) * 100, partial: false, over: false },
      { label: 'Refunds', words: '1 payment', amount: '+₹900', tone: 'in', bar: 0, partial: false, over: false },
    ]);
  });
  it('draws a budget against its own limit, red only when over', () => {
    const rows = [
      cardRow('Shopping', 5240, { limit: 5000, detail: '₹240 over' }), cardRow('Travel', 2000, { limit: 4000, detail: '₹2,000 left' }),
      cardRow('Gifts', 1000, { limit: 1000, detail: '₹0 left' }), cardRow('Fees', 10, { limit: 0, detail: '₹10 over' }), cardRow('Rent', 0, { limit: 0 }),
    ];
    expect(linesOf(card({ kind: 'BUDGETS', rows })).map((l) => [l.words, l.tone, l.bar, l.over])).toEqual([
      ['of ₹5,000, ₹240 over', 'out', 100, true], ['of ₹4,000, ₹2,000 left', 'ink', 50, false], ['of ₹1,000, ₹0 left', 'ink', 100, false],
      ['of ₹0, ₹10 over', 'out', 100, true], ['of ₹0', 'ink', 0, false],
    ]);
  });
  it('keeps the sign of a balance and gives it no colour', () => {
    const rows = [cardRow('Savings', 123456789, { detail: 'As of 20 December 2026' }), cardRow('Old account', -250)];
    expect(linesOf(card({ kind: 'BALANCE', shape: 'ROWS', rows }))).toEqual([
      { label: 'Savings', words: 'As of 20 December 2026', amount: '₹12,34,56,789', tone: 'ink', bar: null, partial: false, over: false },
      { label: 'Old account', words: null, amount: '-₹250', tone: 'ink', bar: null, partial: false, over: false },
    ]);
  });
  it('says when an amount is not known, never ₹0', () => {
    expect(linesOf(card({ rows: [cardRow('June 2026', null)] }))[0]).toMatchObject({ amount: null, bar: 0 });
  });
  it('says when a month is only partly there, once its amount is known', () => {
    const months = [cardRow('May 2026', null, { partial: true }), cardRow('June 2026', 300, { partial: true, payments: 2 })];
    expect(linesOf(card({ shape: 'MONTHS', months }), months).map((l) => l.words)).toEqual([null, '2 payments, part of the month']);
  });
  it('draws no bar when nothing is above zero', () => {
    expect(linesOf(card({ rows: [cardRow('A', 0), cardRow('B', -5)] })).map((l) => l.bar)).toEqual([0, 0]);
  });
});

describe('columnsOf', () => {
  const months = (n: number, amount = 6440) => Array.from({ length: n }, (_, i) =>
    cardRow(['January', 'February', 'March', 'April', 'May', 'June', 'July'][i] + ' 2026', amount - i));
  const spending = (rows: ReturnType<typeof months>) => card({ kind: 'SPENDING', shape: 'MONTHS', period: 'June 2026', months: rows });
  it('draws up to six months as columns, with the month asked about marked', () => {
    const columns = columnsOf(spending(months(6)))!;
    expect(columns.map((c) => c.short)).toEqual(['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun']);
    expect(columns.map((c) => c.asked)).toEqual([false, false, false, false, false, true]);
    expect(columns[0]).toMatchObject({ label: 'January 2026', amount: '₹6,440', bar: 100 });
  });
  it('leaves seven months, and amounts too wide for a column, to rows', () => {
    expect(columnsOf(spending(months(7)))).toBeNull();
    expect(columnsOf(spending(months(6, 12345)))).toBeNull();
    expect(columnsOf(spending(months(4, 12345)))).not.toBeNull();
  });
  it('has none for another shape or no months', () => {
    expect(columnsOf(card())).toBeNull();
    expect(columnsOf(spending([]))).toBeNull();
  });
});

it('knows the three shapes', () => {
  expect(['ROWS', 'BARS', 'MONTHS', 'PIE'].map((shape) => isKnownShape(card({ shape })))).toEqual([true, true, true, false]);
});

it('says the day of an answer from an earlier day only', () => {
  expect(asOfLine(card({ asOf: '2026-12-25' }), '2026-12-25')).toBeNull();
  expect(asOfLine(card({ asOf: '2026-12-24' }), '2026-12-25')).toBe('As of 24 December');
  expect(asOfLine(card({ asOf: '2025-12-24' }), '2026-12-25')).toBe('As of 24 December 2025');
  expect(asOfLine(card({ asOf: null }), '2026-12-25')).toBeNull();
});
