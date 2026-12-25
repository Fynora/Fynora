import type { UnresolvedRow, UnresolvedSender } from '../types';
import { reviewItems, shownItems } from './refundQuestions';

const suggestion = { purchaseTransactionId: 'p1', label: 'Train App', date: '2026-10-27', amount: 421, costAfter: 141 };

function row(id: string, amount: number, date: string, refundSuggestion?: UnresolvedRow['refundSuggestion']): UnresolvedRow {
  return { id, amount, date, description: 'UPI TRAIN APP', accountName: 'Savings One', refundSuggestion };
}
function sender(label: string, rows: UnresolvedRow[]): UnresolvedSender {
  return {
    sampleTransactionId: rows[0].id, label, senderKnown: true, count: rows.length, senderPaymentCount: 9,
    total: rows.reduce((n, r) => n + r.amount, 0), latestDate: rows[0].date, accountName: 'Savings One', rows,
  };
}

describe('reviewItems', () => {
  it('asks about one payment on its own and leaves the sender the other two', () => {
    const trainApp = sender('Train App', [
      row('a', 280, '2026-10-31', suggestion), row('b', 50, '2026-10-20'), row('c', 70.5, '2026-10-10'),
    ]);
    const items = reviewItems([trainApp]);

    expect(items.map((i) => i.key)).toEqual(['refund-a', 'sender-b']);
    expect(items[0]).toMatchObject({ kind: 'refund', row: { id: 'a' }, sender: { label: 'Train App' } });
    expect(items[1]).toMatchObject({
      kind: 'sender',
      sender: { count: 2, total: 120.5, latestDate: '2026-10-20', sampleTransactionId: 'b', senderPaymentCount: 9 },
    });
  });

  it('adds paise without a rounding tail', () => {
    const s = sender('Train App', [row('a', 5, '2026-10-31', suggestion), row('b', 0.1, '2026-10-20'), row('c', 0.2, '2026-10-10')]);
    expect(reviewItems([s])[1]).toMatchObject({ sender: { total: 0.3 } });
  });

  it('names the account of the payments left', () => {
    const s = sender('Train App', [row('a', 5, '2026-10-31', suggestion), { ...row('b', 1, '2026-10-20'), accountName: 'Card Two' }]);
    expect(reviewItems([s])[1]).toMatchObject({ sender: { accountName: 'Card Two' } });
  });

  it('leaves no sender behind when every payment has its own question', () => {
    const items = reviewItems([sender('Train App', [row('a', 280, '2026-10-31', suggestion), row('b', 90, '2026-10-20', suggestion)])]);
    expect(items.map((i) => i.key)).toEqual(['refund-a', 'refund-b']);
  });

  it('puts the largest first', () => {
    const items = reviewItems([sender('Asha', [row('x', 500, '2026-10-01')]), sender('Train App', [row('a', 900, '2026-10-31', suggestion)])]);
    expect(items.map((i) => i.key)).toEqual(['refund-a', 'sender-x']);
  });

  it("gives today's list for a server that sends no suggestion, or null", () => {
    const senders = [sender('Asha', [row('x', 500, '2026-10-01')]), sender('Ravi', [row('y', 20, '2026-10-01', null)])];
    expect(reviewItems(senders)).toEqual(senders.map((s) => ({ kind: 'sender', key: `sender-${s.sampleTransactionId}`, sender: s })));
  });
});

describe('shownItems', () => {
  const items = reviewItems([
    sender('A', [row('a', 900, '2026-10-01', suggestion)]), sender('B', [row('b', 800, '2026-10-01')]),
    sender('C', [row('c', 700, '2026-10-01')]), sender('D', [row('d', 600, '2026-10-01')]),
  ]);

  it('keeps to the limit, and says whether more wait', () => {
    expect(shownItems(items, [], 3).shown.map((i) => i.key)).toEqual(['refund-a', 'sender-b', 'sender-c']);
    expect(shownItems(items, [], 3).more).toBe(true);
    expect(shownItems(items, []).shown).toHaveLength(4);
  });

  it('keeps an answered question in its place after the list drops it, outside the limit', () => {
    const answered = items.filter((i) => i.kind === 'refund');
    const { shown, more } = shownItems(items.slice(1), answered, 3);
    expect(shown.map((i) => i.key)).toEqual(['refund-a', 'sender-b', 'sender-c', 'sender-d']);
    expect(more).toBe(false);
  });

  it('shows an answered question once when the list still has it', () => {
    const answered = items.filter((i) => i.kind === 'refund');
    expect(shownItems(items, answered).shown.filter((i) => i.key === 'refund-a')).toHaveLength(1);
    expect(shownItems(items, answered, 3).more).toBe(false); // answered, so nothing more waits
  });
});
