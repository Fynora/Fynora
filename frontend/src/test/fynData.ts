import type { FynAnswer, FynAskResponse, FynCard, FynCardRow, FynHome, FynQuestion } from '../api/endpoints';

// Every name and amount here is invented.
export const cardRow = (label: string, amount: number | null, over: Partial<FynCardRow> = {}): FynCardRow =>
  ({ label, amount, limit: null, payments: null, detail: null, partial: false, ...over });

export const card = (over: Partial<FynCard> = {}): FynCard => ({
  kind: 'SPENDING', title: 'Spending in November 2026', period: 'November 2026', shape: 'BARS',
  rows: [cardRow('Rent', 18000, { payments: 1 }), cardRow('Food & Dining', 9650, { payments: 21 }), cardRow('Refunds', -900, { payments: 1 })],
  months: [], total: cardRow('Total', 26750), notes: [],
  coverage: { status: 'COMPLETE', note: null, through: '2026-11-30', offerStatement: false }, asOf: '2026-12-25', ...over,
});

export const answer = (over: Partial<FynAnswer> = {}): FynAnswer =>
  ({ sentence: 'You spent ₹26,750 in November 2026.', note: null, offerStatement: false, cards: [card()], ...over });

export const question = (text: string, over: Partial<FynQuestion> = {}): FynQuestion =>
  ({ text, lookup: 'SPENDING', categories: [], from: '2026-11', to: '2026-11', ...over });

export const NOVEMBER = question('How much did I spend in November 2026?');
export const RENT = question('How much went to Rent in November 2026?', { categories: ['Rent'] });
export const BUDGETS = question('Am I over any budget?', { lookup: 'BUDGETS', from: null, to: null });

export const asked = (over: Partial<FynAskResponse> = {}): FynAskResponse => ({
  conversationId: 'chat-1', messageId: 'm-1', question: NOVEMBER.text, reply: 'You spent ₹26,750 in November 2026.',
  answer: answer(), next: [RENT], ...over,
});

export const home = (over: Partial<FynHome> = {}): FynHome => ({
  hasRecords: true, checks: [], checksTotal: 0, covered: 'From your statements: savings to 20 December.',
  questions: [NOVEMBER, RENT, BUDGETS], typed: { state: 'READY', left: 2, limit: 3 }, ...over,
});
