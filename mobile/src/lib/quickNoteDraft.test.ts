import * as SecureStore from 'expo-secure-store';
import { clearDraft, DRAFT_MAX_TEXT, loadDraft, saveDraft } from './quickNoteDraft';

const KEY = 'quick_note_draft';

let stored: Record<string, string> = {};
beforeEach(() => {
  stored = {};
  jest.spyOn(SecureStore, 'getItemAsync').mockImplementation(async (k) => stored[k] ?? null);
  jest.spyOn(SecureStore, 'setItemAsync').mockImplementation(async (k, v) => { stored[k] = v; });
  jest.spyOn(SecureStore, 'deleteItemAsync').mockImplementation(async (k) => { delete stored[k]; });
});
afterEach(() => jest.restoreAllMocks());

describe('the half-typed note', () => {
  it('gives back what was saved', async () => {
    await saveDraft('250 chai', 'CASH');
    expect(await loadDraft()).toEqual({ text: '250 chai', paidWith: 'CASH' });
    await saveDraft('chai', 'BANK');
    expect(await loadDraft()).toEqual({ text: 'chai', paidWith: 'BANK' });
  });

  it('keeps the text as typed, spaces and all', async () => {
    await saveDraft('250 chai ', 'BANK');
    expect((await loadDraft())?.text).toBe('250 chai ');
  });

  it('has nothing to give before anything is saved', async () => {
    expect(await loadDraft()).toBeNull();
  });

  it('removes the draft when the text is blank', async () => {
    await saveDraft('250 chai', 'BANK');
    await saveDraft('   ', 'BANK');
    expect(stored[KEY]).toBeUndefined();
    expect(await loadDraft()).toBeNull();
    await saveDraft('250 chai', 'BANK');
    await saveDraft('', 'CASH');
    expect(stored[KEY]).toBeUndefined();
  });

  it('clears', async () => {
    await saveDraft('250 chai', 'BANK');
    await clearDraft();
    expect(stored[KEY]).toBeUndefined();
    expect(await loadDraft()).toBeNull();
  });

  it.each([
    ['not JSON', '{oops'],
    ['a bare string', '"250 chai"'],
    ['a list', '[]'],
    ['nothing in it', 'null'],
    ['no text', '{"paidWith":"BANK"}'],
    ['text that is not text', '{"text":250,"paidWith":"BANK"}'],
    ['blank text', '{"text":"  ","paidWith":"BANK"}'],
    ['a way of paying that does not exist', '{"text":"250 chai","paidWith":"UPI"}'],
    ['no way of paying', '{"text":"250 chai"}'],
  ])('returns null for stored text that is not a draft: %s', async (_name, value) => {
    stored[KEY] = value;
    expect(await loadDraft()).toBeNull();
  });

  it('keeps only the start of a very long line, so the phone never refuses to store it', async () => {
    await saveDraft('क'.repeat(DRAFT_MAX_TEXT + 300), 'BANK');
    expect(await loadDraft()).toEqual({ text: 'क'.repeat(DRAFT_MAX_TEXT), paidWith: 'BANK' });
    // Three bytes a letter is the most a letter in one unit takes; the whole stored value stays under 2,048.
    expect(new TextEncoder().encode(stored[KEY]).length).toBeLessThan(2048);
  });

  it('never cuts a character in half', async () => {
    await saveDraft(`${'a'.repeat(DRAFT_MAX_TEXT - 1)}😀`, 'BANK');
    expect((await loadDraft())?.text).toBe('a'.repeat(DRAFT_MAX_TEXT - 1));
  });

  it('does not fail when the phone cannot read or write its store', async () => {
    jest.spyOn(SecureStore, 'setItemAsync').mockRejectedValue(new Error('no'));
    jest.spyOn(SecureStore, 'getItemAsync').mockRejectedValue(new Error('no'));
    jest.spyOn(SecureStore, 'deleteItemAsync').mockRejectedValue(new Error('no'));
    await expect(saveDraft('250 chai', 'BANK')).resolves.toBeUndefined();
    await expect(loadDraft()).resolves.toBeNull();
    await expect(clearDraft()).resolves.toBeUndefined();
    await expect(saveDraft('', 'BANK')).resolves.toBeUndefined();
  });
});
