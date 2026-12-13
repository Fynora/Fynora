import * as SecureStore from 'expo-secure-store';
import { clearSeen, NOTICES_KEY, noteSeen, orderNotices, readSeen, writeSeen, type NoticeId, type SeenLog } from './noticeQueue';

const ALL: NoticeId[] = ['limitedHistory', 'activationQuestion', 'quickSort', 'gettingStarted', 'exitSurvey'];

let stored: Record<string, string> = {};
beforeEach(() => {
  stored = {};
  jest.spyOn(SecureStore, 'getItemAsync').mockImplementation(async (k) => stored[k] ?? null);
  jest.spyOn(SecureStore, 'setItemAsync').mockImplementation(async (k, v) => { stored[k] = v; });
});
afterEach(() => jest.restoreAllMocks());

describe('the order of notices', () => {
  it('is fixed, whatever order they become available in', () => {
    expect(orderNotices(ALL, {})).toEqual(['exitSurvey', 'gettingStarted', 'quickSort', 'activationQuestion', 'limitedHistory']);
    expect(orderNotices(['limitedHistory'], {})).toEqual(['limitedHistory']);
  });

  it('moves a notice left unanswered on three separate days to the back', () => {
    let log: SeenLog = {};
    for (let i = 0; i < 3; i++) log = noteSeen(log, 'exitSurvey', '2026-12-10');
    expect(orderNotices(ALL, log)[0]).toBe('exitSurvey');
    log = noteSeen(noteSeen(log, 'exitSurvey', '2026-12-11'), 'exitSurvey', '2026-12-14');
    expect(orderNotices(ALL, log)).toEqual(['gettingStarted', 'quickSort', 'activationQuestion', 'limitedHistory', 'exitSurvey']);
  });

  it('starts the count again once one is answered', () => {
    const log = clearSeen({ quickSort: ['2026-12-01', '2026-12-02', '2026-12-03'] }, 'quickSort');
    expect(orderNotices(['quickSort', 'limitedHistory'], log)[0]).toBe('quickSort');
  });
});

describe('what is remembered', () => {
  it('is kept for the account it belongs to, and no one else', async () => {
    await writeSeen('a@example.com', { gettingStarted: ['2026-12-10'] });
    expect(await readSeen('A@example.com')).toEqual({ gettingStarted: ['2026-12-10'] });
    expect(await readSeen('b@example.com')).toEqual({});
    await writeSeen('b@example.com', { quickSort: ['2026-12-11'] });
    expect(await readSeen('a@example.com')).toEqual({ gettingStarted: ['2026-12-10'] });
  });

  it('does not store the email address', async () => {
    await writeSeen('a@example.com', { gettingStarted: ['2026-12-10'] });
    expect(JSON.stringify(stored)).not.toContain('example');
  });

  it.each(['{', '5', 'null', '{"x":{"gettingStarted":"yes"}}', '[]'])('reads %s as nothing seen', async (bad) => {
    stored[NOTICES_KEY] = bad;
    expect(await readSeen('a@example.com')).toEqual({});
  });

  it('drops a log with something other than days in it', async () => {
    await writeSeen('a@example.com', { gettingStarted: ['2026-12-10'] });
    stored[NOTICES_KEY] = stored[NOTICES_KEY].replace('"2026-12-10"', '7');
    expect(await readSeen('a@example.com')).toEqual({});
  });
});
