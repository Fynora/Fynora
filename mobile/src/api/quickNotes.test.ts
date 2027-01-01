import { notesApi, type QuickNote, type QuickNoteSave } from './endpoints';
import { api } from './client';

jest.mock('./client', () => ({
  api: { get: jest.fn(), post: jest.fn(), put: jest.fn(), delete: jest.fn() },
  rawApi: {},
}));

const mocked = api as unknown as { get: jest.Mock; post: jest.Mock; put: jest.Mock; delete: jest.Mock };

const NOTE: QuickNote = {
  id: 'note-1', amount: 250, words: 'chai', paidWith: 'BANK', noteDate: '2026-12-31',
  createdAt: '2026-12-31T07:45:20Z', removed: false,
};
const BODY: QuickNoteSave = { amount: 250, words: 'chai', paidWith: 'BANK', noteDate: '2026-12-31', idempotencyKey: 'key-1' };

beforeEach(() => jest.clearAllMocks());

describe('notesApi', () => {
  it('lists the notes with their total and count', async () => {
    mocked.get.mockResolvedValue({ data: { notes: [NOTE], total: 250, count: 1 } });
    await expect(notesApi.list()).resolves.toEqual({ notes: [NOTE], total: 250, count: 1 });
    expect(mocked.get).toHaveBeenCalledWith('/notes');
  });

  it('saves a note, sending the key that makes a repeat harmless', async () => {
    mocked.post.mockResolvedValue({ data: NOTE });
    await expect(notesApi.create(BODY)).resolves.toEqual(NOTE);
    expect(mocked.post).toHaveBeenCalledWith('/notes', BODY);
  });

  it('gives back the removed mark of a save that arrived after the note was removed', async () => {
    mocked.post.mockResolvedValue({ data: { ...NOTE, words: '', removed: true } });
    await expect(notesApi.create(BODY)).resolves.toMatchObject({ removed: true });
  });

  it('changes a note by its id', async () => {
    mocked.put.mockResolvedValue({ data: { ...NOTE, amount: 300 } });
    await expect(notesApi.update('note-1', { ...BODY, amount: 300 })).resolves.toMatchObject({ amount: 300 });
    expect(mocked.put).toHaveBeenCalledWith('/notes/note-1', { ...BODY, amount: 300 });
  });

  it('removes a note by its id and answers nothing', async () => {
    mocked.delete.mockResolvedValue({ data: null });
    await expect(notesApi.remove('note-1')).resolves.toBeUndefined();
    expect(mocked.delete).toHaveBeenCalledWith('/notes/note-1');
  });

  // The words and the amount travel in the body. An address is written to server and proxy logs.
  it('never puts the words or the amount in the address', async () => {
    mocked.post.mockResolvedValue({ data: NOTE });
    mocked.put.mockResolvedValue({ data: NOTE });
    await notesApi.create(BODY);
    await notesApi.update('note-1', BODY);
    for (const call of [...mocked.post.mock.calls, ...mocked.put.mock.calls]) {
      expect(call[0]).not.toContain('chai');
      expect(call[0]).not.toContain('250');
      expect(call[2]).toBeUndefined();
    }
  });
});
