import { describe, it, expect } from 'vitest';
import type { EventFigures, EventListItem } from '../api/endpoints';
import { MAX_BILLS_AT_ONCE, dateRange, eventPath, figureRows, friendBillParts, isTaken, moveQuestion, orderEvents, otherBillRequest, takenOf, toggleChosen } from './events';
import type { FriendBillForm } from './events';

const figures = (over: Partial<EventFigures> = {}): EventFigures => ({
  total: 4200, youPaid: 4200, yourShare: 2600, owedToYou: 1600, youOwe: 0, net: 1600, office: null, ...over,
});

const item = (id: string, status: EventListItem['status']): EventListItem => ({
  id, name: id, startDate: null, endDate: null, status, billCount: 1, total: 100,
});

describe('figureRows', () => {
  it('figureRowsHideYouOweAtZero', () => {
    expect(figureRows(figures()).map((r) => r.label)).toEqual(['Trip total', 'You paid', 'Your share', 'Owed to you']);
    const six = figureRows(figures({ youOwe: 250, net: 1350 }));
    expect(six.map((r) => r.label)).toEqual(['Trip total', 'You paid', 'Your share', 'Owed to you', 'You owe', 'Net']);
    expect(six.map((r) => r.amount)).toEqual([4200, 4200, 2600, 1600, 250, 1350]);
  });
});

describe('orderEvents', () => {
  it('orderEventsPutsActiveFirstAndHidesArchived', () => {
    const list = [item('a', 'FINISHED'), item('b', 'ACTIVE'), item('c', 'ARCHIVED')];
    expect(orderEvents(list, false).map((e) => e.id)).toEqual(['b', 'a']);
    expect(orderEvents(list, true).map((e) => e.id)).toEqual(['b', 'a', 'c']);
  });
});

describe('dateRange', () => {
  it('dateRangeReadsEachShape', () => {
    expect(dateRange('2026-12-03', '2026-12-07')).toBe('3 Dec – 7 Dec 2026');
    expect(dateRange('2026-12-29', '2027-01-02')).toBe('29 Dec 2026 – 2 Jan 2027');
    expect(dateRange('2026-12-03', null)).toBe('From 3 Dec 2026');
    expect(dateRange(null, '2026-12-07')).toBe('Until 7 Dec 2026');
    expect(dateRange(null, null)).toBeNull();
  });
});

describe('isTaken', () => {
  it('isTakenReadsTheCode', () => {
    expect(isTaken({ response: { data: { errorCode: 'TXN_030' } } })).toBe(true);
    expect(isTaken({ response: { data: { errorCode: 'VAL_001' } } })).toBe(false);
    expect(isTaken(new Error('offline'))).toBe(false);
  });
});

describe('eventPath', () => {
  it('eventPathIsUnderEvents', () => {
    expect(eventPath('e-1')).toBe('/app/events/e-1');
  });
});

describe('toggleChosen', () => {
  it('stopsAt200: the server takes 200 at once; untick always works', () => {
    const full = Array.from({ length: MAX_BILLS_AT_ONCE }, (_, i) => `t-${i}`);
    expect(MAX_BILLS_AT_ONCE).toBe(200);
    expect(toggleChosen(full, 't-200')).toBe(full);
    expect(toggleChosen(full, 't-0')).toHaveLength(199);
    expect(toggleChosen(['a'], 'b')).toEqual(['a', 'b']);
  });
});

describe('takenOf and moveQuestion', () => {
  const refusal = (taken: unknown) => ({ response: { status: 409, data: { errorCode: 'TXN_030', details: { taken } } } });
  const titles: Record<string, string> = { hotel: 'Sample Hotel', cab: 'Sample Cab' };
  const titleOf = (id: string) => titles[id] ?? null;

  it('takenOf readsTheServerList', () => {
    expect(takenOf(refusal([{ billId: 'hotel', eventId: 'e1', eventName: 'Sample Goa trip' }])))
      .toEqual([{ billId: 'hotel', eventId: 'e1', eventName: 'Sample Goa trip' }]);
  });

  it('takenOf isEmptyWhenTheServerSentNoList', () => {
    expect(takenOf({ response: { status: 409, data: { errorCode: 'TXN_030' } } })).toEqual([]);
    expect(takenOf(refusal('nonsense'))).toEqual([]);
    expect(takenOf(refusal([{ billId: 7 }]))).toEqual([]);
    expect(takenOf(null)).toEqual([]);
  });

  it('moveQuestion namesOnePaymentAndItsEvent', () => {
    expect(moveQuestion([{ billId: 'hotel', eventId: 'e1', eventName: 'Sample Goa trip' }], titleOf))
      .toBe('Sample Hotel is in Sample Goa trip. Move it here?');
  });

  it('moveQuestion countsSeveral', () => {
    expect(moveQuestion([
      { billId: 'hotel', eventId: 'e1', eventName: 'Sample Goa trip' },
      { billId: 'cab', eventId: 'e2', eventName: 'Sample Pune weekend' },
    ], titleOf)).toBe('2 of these are in other events (Sample Goa trip, Sample Pune weekend). Move them here?');
    expect(moveQuestion([
      { billId: 'hotel', eventId: 'e1', eventName: 'Sample Goa trip' },
      { billId: 'cab', eventId: 'e1', eventName: 'Sample Goa trip' },
    ], titleOf)).toBe('2 of these are in Sample Goa trip. Move them here?');
  });

  it('moveQuestion fallsBackWithoutNames', () => {
    expect(moveQuestion([], titleOf)).toBe('One of these is in another event. Move it here?');
    expect(moveQuestion([{ billId: 'gone', eventId: 'e1', eventName: '' }], titleOf))
      .toBe('One of these is in another event. Move it here?');
    expect(moveQuestion([{ billId: 'gone', eventId: 'e1', eventName: 'Sample Goa trip' }], titleOf))
      .toBe('One of these is in Sample Goa trip. Move it here?');
  });
});

describe('bills a friend paid (Part 16 PR 3)', () => {
  it('friendBillPartsPayerKeepsPaise', () => {
    // 1000 among three equally (me, one friend, and the payer): the payer keeps the leftover paisa.
    expect(friendBillParts(1000, 'EQUAL', [1, 1], 1)).toEqual({ each: [333.33, 333.33], payer: 333.34 });
    expect(friendBillParts(1000, 'PARTS', [2, 1], 1)).toEqual({ each: [500, 250], payer: 250 });
    expect(friendBillParts(1000, 'AMOUNT', [400, 100], 0)).toEqual({ each: [400, 100], payer: 500 });
  });

  it('friendBillPartsMatchTheServer: what the server stored for the same bills', () => {
    // Read back from the server: 1000.01 by parts, payer 1, me 2, a friend 3.
    expect(friendBillParts(1000.01, 'PARTS', [2, 3], 1)).toEqual({ each: [333.33, 500], payer: 166.68 });
    // A payer with no parts keeps only what is left over (nothing here).
    expect(friendBillParts(1000, 'PARTS', [1, 1], 0)).toEqual({ each: [500, 500], payer: 0 });
  });

  it('requestMapsLeftOut', () => {
    const req = otherBillRequest({
      payer: { key: 'vpa:priya.sample' }, date: '2026-12-05', total: 3000, note: ' Sample dinner ', categoryId: null,
      mode: 'EQUAL', payerParts: 1, includeMe: false, myParts: 1, myAmount: 0,
      others: [{ newName: 'Sample Rahul', amount: 0, parts: 1 }],
    });
    expect(req).toEqual({
      payerKey: 'vpa:priya.sample', date: '2026-12-05', total: 3000, note: 'Sample dinner', mode: 'EQUAL',
      includeMe: false, parts: [{ newName: 'Sample Rahul' }],
    });
  });

  it('requestSendsPartsAndAmountsByMode', () => {
    const base: Omit<FriendBillForm, 'mode'> = {
      payer: { newName: 'Sample Priya' }, date: '2026-12-05', total: 3000, note: 'Sample dinner', categoryId: 'c1',
      payerParts: 1, includeMe: true, myParts: 2, myAmount: 1000,
      others: [{ key: 'vpa:rahul.sample', amount: 500, parts: 1 }],
    };
    expect(otherBillRequest({ ...base, mode: 'PARTS' })).toEqual({
      payerNewName: 'Sample Priya', date: '2026-12-05', total: 3000, note: 'Sample dinner', categoryId: 'c1',
      mode: 'PARTS', includeMe: true, payerParts: 1, myParts: 2, parts: [{ personKey: 'vpa:rahul.sample', parts: 1 }],
    });
    expect(otherBillRequest({ ...base, mode: 'AMOUNT' })).toEqual({
      payerNewName: 'Sample Priya', date: '2026-12-05', total: 3000, note: 'Sample dinner', categoryId: 'c1',
      mode: 'AMOUNT', includeMe: true, myAmount: 1000, parts: [{ personKey: 'vpa:rahul.sample', amount: 500 }],
    });
  });
});
