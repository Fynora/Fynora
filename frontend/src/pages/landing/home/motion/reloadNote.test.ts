import { afterEach, describe, expect, it, vi } from 'vitest';
import { NOTE_KEY, takeNote, writeNote, type Noted } from './reloadNote';

const BELOW: Noted = { y: 5020, place: { at: 'below', past: 419, by: { id: 'features', n: 1, tag: 'SECTION', top: -40, height: 1720, head: 200 } } };
const IN_FILM: Noted = { y: 2236, place: { at: 'film', u: 2.6, step: 2 } };

/** What another page would have left: the same note, from a page opened at another moment. */
const fromAnotherPage = (note: unknown): Record<string, unknown> => ({ ...(note as Record<string, unknown>), from: performance.timeOrigin - 1000 });
const entry = (): Record<string, unknown> => window.history.state as Record<string, unknown>;

describe('the note of where a visitor was, kept in the page’s history entry', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    window.history.replaceState(null, '');
  });

  it('is written beside what the entry already holds, and taken out again without touching that', () => {
    window.history.replaceState({ idx: 3, key: 'abc', usr: { from: '/pricing' } }, '');
    writeNote(BELOW);
    expect(entry()).toEqual({ idx: 3, key: 'abc', usr: { from: '/pricing' }, [NOTE_KEY]: { from: performance.timeOrigin, ...BELOW } });

    writeNote(null);
    expect(entry()).toEqual({ idx: 3, key: 'abc', usr: { from: '/pricing' } });
  });

  it('writes nothing to the browser’s storage and sets no cookie', () => {
    const set = vi.spyOn(Storage.prototype, 'setItem');
    const before = document.cookie;
    writeNote(BELOW);
    takeNote();
    expect(set).not.toHaveBeenCalled();
    expect(document.cookie).toBe(before);
  });

  it('does not touch an entry that has no note when there is none to write', () => {
    const replace = vi.spyOn(window.history, 'replaceState');
    writeNote(null);
    expect(replace).not.toHaveBeenCalled();
  });

  it('is written into an entry that holds nothing yet', () => {
    writeNote(IN_FILM);
    expect(entry()).toEqual({ [NOTE_KEY]: { from: performance.timeOrigin, ...IN_FILM } });
  });

  it('leaves alone a state that is not a plain record', () => {
    window.history.replaceState('someone else’s', '');
    writeNote(BELOW);
    expect(window.history.state).toBe('someone else’s');
    expect(takeNote()).toBeNull();
    expect(window.history.state).toBe('someone else’s');
  });

  it.each([
    ['below the film', BELOW],
    ['inside the film', IN_FILM],
    ['below the film, with no part to go by', { y: 9000, place: { at: 'below', past: 4000, by: null } } satisfies Noted],
  ])('gives back a note another page left, %s, and takes it out of the entry', (_name, note) => {
    window.history.replaceState({ idx: 0, [NOTE_KEY]: fromAnotherPage(note) }, '');
    expect(takeNote()).toEqual(note);
    expect(entry()).toEqual({ idx: 0 });
    expect(takeNote()).toBeNull();
  });

  it('does not give back a note this same page wrote, and still takes it out', () => {
    window.history.replaceState({ idx: 0 }, '');
    writeNote(BELOW);
    expect(takeNote()).toBeNull();
    expect(entry()).toEqual({ idx: 0 });
  });

  it.each([
    ['not a record', 'left'],
    ['an array', [1, 2]],
    ['no page it came from', { y: 5020, place: BELOW.place }],
    ['no height', fromAnotherPage({ place: BELOW.place })],
    ['a height that is not a number', fromAnotherPage({ y: '5020', place: BELOW.place })],
    ['a height that is not finite', fromAnotherPage({ y: Number.POSITIVE_INFINITY, place: BELOW.place })],
    ['the top of the page', fromAnotherPage({ y: 0, place: BELOW.place })],
    ['no place', fromAnotherPage({ y: 5020 })],
    ['a place of no known kind', fromAnotherPage({ y: 5020, place: { at: 'above' } })],
    ['a step that is not a step', fromAnotherPage({ y: 2236, place: { at: 'film', u: 2.6, step: 7 } })],
    ['a moment of the film that is not a number', fromAnotherPage({ y: 2236, place: { at: 'film', u: 'x', step: 2 } })],
    ['a distance that is not a number', fromAnotherPage({ y: 5020, place: { at: 'below', past: null, by: null } })],
    ['a part with no id', fromAnotherPage({ y: 5020, place: { at: 'below', past: 419, by: { n: 1, tag: 'SECTION', top: 0, height: 10, head: null } } })],
    ['a part whose place among the parts is not a whole number', fromAnotherPage({ y: 5020, place: { at: 'below', past: 419, by: { id: 'features', n: 1.5, tag: 'SECTION', top: 0, height: 10, head: null } } })],
    ['a part whose heading place is not a number', fromAnotherPage({ y: 5020, place: { at: 'below', past: 419, by: { id: 'features', n: 1, tag: 'SECTION', top: 0, height: 10, head: 'x' } } })],
  ])('gives back nothing for what is not a note (%s), and takes it out', (_name, found) => {
    window.history.replaceState({ idx: 0, [NOTE_KEY]: found }, '');
    expect(takeNote()).toBeNull();
    expect(entry()).toEqual({ idx: 0 });
  });

  it('costs nothing but the note in a browser that refuses to write it', () => {
    vi.spyOn(window.history, 'replaceState').mockImplementation(() => {
      throw new DOMException('too many calls', 'SecurityError');
    });
    expect(() => writeNote(BELOW)).not.toThrow();
    expect(() => takeNote()).not.toThrow();
  });
});
