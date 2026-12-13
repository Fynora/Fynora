import { beforeEach, describe, expect, it } from 'vitest';
import { clearSeen, NOTICES_KEY, noteSeen, orderNotices, readSeen, writeSeen, type NoticeId, type SeenLog } from './noticeQueue';

const ALL: NoticeId[] = ['limitedHistory', 'activationQuestion', 'quickSort', 'gettingStarted'];

describe('the order of notices', () => {
  it('is fixed, whatever order they become available in', () => {
    expect(orderNotices([...ALL, 'exitSurvey'], {})).toEqual(['exitSurvey', 'gettingStarted', 'quickSort', 'activationQuestion', 'limitedHistory']);
    expect(orderNotices(['limitedHistory'], {})).toEqual(['limitedHistory']);
  });

  it('moves a notice left unanswered on three separate days to the back', () => {
    let log: SeenLog = {};
    log = noteSeen(log, 'gettingStarted', '2026-12-10');
    log = noteSeen(log, 'gettingStarted', '2026-12-10');
    log = noteSeen(log, 'gettingStarted', '2026-12-10');
    expect(orderNotices(ALL, log)[0]).toBe('gettingStarted');
    log = noteSeen(noteSeen(log, 'gettingStarted', '2026-12-11'), 'gettingStarted', '2026-12-14');
    expect(orderNotices(ALL, log)).toEqual(['quickSort', 'activationQuestion', 'limitedHistory', 'gettingStarted']);
  });

  it('starts the count again once one is answered', () => {
    let log: SeenLog = { quickSort: ['2026-12-01', '2026-12-02', '2026-12-03'] };
    log = clearSeen(log, 'quickSort');
    expect(orderNotices(['quickSort', 'limitedHistory'], log)[0]).toBe('quickSort');
  });
});

describe('what is remembered', () => {
  beforeEach(() => localStorage.clear());

  it('is kept for the account it belongs to, and no one else', () => {
    writeSeen('a@example.com', { gettingStarted: ['2026-12-10'] });
    expect(readSeen('A@example.com')).toEqual({ gettingStarted: ['2026-12-10'] });
    expect(readSeen('b@example.com')).toEqual({});
    writeSeen('b@example.com', { quickSort: ['2026-12-11'] });
    expect(readSeen('a@example.com')).toEqual({ gettingStarted: ['2026-12-10'] });
  });

  it('does not store the email address', () => {
    writeSeen('a@example.com', { gettingStarted: ['2026-12-10'] });
    expect(JSON.stringify({ ...localStorage })).not.toContain('example');
  });

  it('reads anything unreadable as nothing seen', () => {
    for (const bad of ['{', '5', 'null', '{"x":{"gettingStarted":"yes"}}', '[]']) {
      localStorage.setItem(NOTICES_KEY, bad);
      expect(readSeen('a@example.com')).toEqual({});
    }
    writeSeen('a@example.com', { gettingStarted: ['2026-12-10'] });
    const stored = localStorage.getItem(NOTICES_KEY)!.replace('"2026-12-10"', '7');
    localStorage.setItem(NOTICES_KEY, stored);
    expect(readSeen('a@example.com')).toEqual({});
  });
});
