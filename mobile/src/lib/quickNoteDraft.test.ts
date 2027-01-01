import * as SecureStore from 'expo-secure-store';
import {
  clearDraft, DRAFT_MAX_TEXT, forgetUnsent, loadDraft, loadUnsent, saveDraft, saveUnsent, UNSENT_MAX, type UnsentNote,
} from './quickNoteDraft';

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

describe('lines that are not notes yet', () => {
  const unsent = (n: number, over: Partial<UnsentNote> = {}): UnsentNote => (
    { key: `key-${n}`, line: `${n}0 chai`, paidWith: 'BANK', noteDate: '2026-12-31', ...over }
  );
  const SLOT = (n: number) => `quick_note_unsent_${n}`;

  it('has nothing to give before anything is kept', async () => {
    expect(await loadUnsent()).toEqual([]);
  });

  it('gives back what was kept, in order, each with its key, how it was paid and its day', async () => {
    const lines = [unsent(1), unsent(2, { paidWith: 'CASH', noteDate: '2026-12-30' })];
    await saveUnsent(lines);
    expect(await loadUnsent()).toEqual(lines);
  });

  it('forgets a line that is no longer waiting', async () => {
    await saveUnsent([unsent(1), unsent(2), unsent(3)]);
    await saveUnsent([unsent(2)]);
    expect(await loadUnsent()).toEqual([unsent(2)]);
    await saveUnsent([]);
    expect(await loadUnsent()).toEqual([]);
    expect(Object.keys(stored)).toEqual([]);
  });

  it('forgets one line by its key and leaves the others, and only ever takes away', async () => {
    await saveUnsent([unsent(1), unsent(2), unsent(3)]);
    await forgetUnsent('key-2');
    expect(await loadUnsent()).toEqual([unsent(1), unsent(3)]);
    await forgetUnsent('no-such-key');
    expect(await loadUnsent()).toEqual([unsent(1), unsent(3)]);
    expect(SecureStore.setItemAsync).toHaveBeenCalledTimes(3);
  });

  it('keeps, with a half-typed line given back by Edit, the key and day it was sent under', async () => {
    const given = { key: 'k1', noteDate: '2026-12-30', changed: true };
    await saveDraft('260 chai', 'CASH', given);
    expect(await loadDraft()).toEqual({ text: '260 chai', paidWith: 'CASH', given });
    // A line typed afresh carries none.
    await saveDraft('90 tea', 'BANK');
    expect(await loadDraft()).toEqual({ text: '90 tea', paidWith: 'BANK' });
  });

  it.each([
    ['no key', { noteDate: '2026-12-30', changed: false }],
    ['a blank key', { key: ' ', noteDate: '2026-12-30', changed: false }],
    ['a day that is not a day', { key: 'k1', noteDate: 'yesterday', changed: false }],
    ['no word on whether it was changed', { key: 'k1', noteDate: '2026-12-30' }],
    ['something that is not an object', 'k1'],
  ])('offers the half-typed line without a key when what is kept with it has %s', async (_, given) => {
    await SecureStore.setItemAsync('quick_note_draft', JSON.stringify({ text: '250 chai', paidWith: 'BANK', given }));
    expect(await loadDraft()).toEqual({ text: '250 chai', paidWith: 'BANK' });
  });

  it('keeps that a line was changed after being given back, and says nothing of it otherwise', async () => {
    const plain: UnsentNote = { key: 'k1', line: '250 chai', paidWith: 'BANK', noteDate: '2026-12-31' };
    await saveUnsent([{ ...plain, edited: true }, { ...plain, key: 'k2', edited: false }, { ...plain, key: 'k3' }]);
    expect(await loadUnsent()).toEqual([{ ...plain, edited: true }, { ...plain, key: 'k2' }, { ...plain, key: 'k3' }]);
    expect((await loadUnsent()).map((line) => 'edited' in line)).toEqual([true, false, false]);
  });

  it('lets three lines wait, and has room for as many again', async () => {
    expect(UNSENT_MAX).toBe(3);
    const seven = [1, 2, 3, 4, 5, 6, 7].map((n) => unsent(n));
    await saveUnsent(seven);
    expect(await loadUnsent()).toEqual(seven.slice(0, 6));
  });

  it('forgets every place at sign-out, the spare ones too', async () => {
    await saveUnsent([1, 2, 3, 4, 5, 6].map((n) => unsent(n)));
    await clearDraft();
    expect(stored).toEqual({});
  });

  it('keeps each line in a place of its own, so no stored value grows past what a phone takes', async () => {
    await saveUnsent([unsent(1, { line: 'क'.repeat(DRAFT_MAX_TEXT) }), unsent(2)]);
    for (const value of Object.values(stored)) expect(new TextEncoder().encode(value).length).toBeLessThan(2048);
    expect(Object.keys(stored).sort()).toEqual([SLOT(0), SLOT(1)]);
  });

  it.each([
    ['not JSON', '{oops'],
    ['a list', '[]'],
    ['nothing in it', 'null'],
    ['no key', '{"line":"250 chai","paidWith":"BANK","noteDate":"2026-12-31"}'],
    ['a blank key', '{"key":" ","line":"250 chai","paidWith":"BANK","noteDate":"2026-12-31"}'],
    ['no line', '{"key":"k","paidWith":"BANK","noteDate":"2026-12-31"}'],
    ['a blank line', '{"key":"k","line":" ","paidWith":"BANK","noteDate":"2026-12-31"}'],
    ['a line longer than the box takes', `{"key":"k","line":"${'9'.repeat(DRAFT_MAX_TEXT + 1)}","paidWith":"BANK","noteDate":"2026-12-31"}`],
    ['a way of paying that does not exist', '{"key":"k","line":"250 chai","paidWith":"UPI","noteDate":"2026-12-31"}'],
    ['no day', '{"key":"k","line":"250 chai","paidWith":"BANK"}'],
    ['a day that is not a day', '{"key":"k","line":"250 chai","paidWith":"BANK","noteDate":"yesterday"}'],
  ])('skips stored text that is not such a line, and keeps the rest: %s', async (_name, value) => {
    await saveUnsent([unsent(1), unsent(2)]);
    stored[SLOT(0)] = value;
    expect(await loadUnsent()).toEqual([unsent(2)]);
  });

  it('is cleared with the half-typed note, so the next person on this phone is never offered it', async () => {
    await saveDraft('250 chai', 'BANK');
    await saveUnsent([unsent(1), unsent(2), unsent(3)]);
    await clearDraft();
    expect(await loadUnsent()).toEqual([]);
    expect(Object.keys(stored)).toEqual([]);
  });

  it('stays when the box is emptied: an empty box forgets only the half-typed note', async () => {
    await saveUnsent([unsent(1)]);
    await saveDraft('250 chai', 'BANK');
    await saveDraft('', 'BANK');
    expect(await loadDraft()).toBeNull();
    expect(await loadUnsent()).toEqual([unsent(1)]);
  });

  it('does not fail when the phone cannot read or write its store', async () => {
    jest.spyOn(SecureStore, 'setItemAsync').mockRejectedValue(new Error('no'));
    jest.spyOn(SecureStore, 'getItemAsync').mockRejectedValue(new Error('no'));
    jest.spyOn(SecureStore, 'deleteItemAsync').mockRejectedValue(new Error('no'));
    await expect(saveUnsent([unsent(1)])).resolves.toBeUndefined();
    await expect(loadUnsent()).resolves.toEqual([]);
    await expect(saveUnsent([])).resolves.toBeUndefined();
    await expect(forgetUnsent('key-1')).resolves.toBeUndefined();
  });
});
