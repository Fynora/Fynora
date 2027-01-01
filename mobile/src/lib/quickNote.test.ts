import type { QuickNote } from '../api/endpoints';
import {
  NOTE_MAX_AMOUNT, NOTE_MAX_WORDS, noteAmountLabel, noteLineFits, noteDayLabel, noteDayStillTaken, notesByDay, notesTotalLine, noteWordsFit, paidWithLabel,
  parseNoteLine, readNoteAmount, todayForNote, wordsUsedBefore,
} from './quickNote';

describe('reading a typed note line', () => {
  it.each([
    ['250 chai', 250, 'chai'], ['chai 250', 250, 'chai'], ['₹1,200 petrol', 1200, 'petrol'],
    ['1,20,000 rent', 120000, 'rent'], ['Rs. 80 auto', 80, 'auto'], ['12.5 tea', 12.5, 'tea'],
    ['250', 250, ''], ['2 samosa 30', 2, 'samosa 30'], ['  40   bus   pass ', 40, 'bus pass'],
  ])('reads %s', (line, amount, words) => expect(parseNoteLine(line)).toEqual({ amount, words }));

  it.each(['', 'tea', '0 tea', '0.00', '250.999 x', '100000000 x', '१२० chai'])('refuses %s', (line) =>
    expect(parseNoteLine(line)).toBeNull());

  // The rupee sign and its spellings are not words, wherever they sit beside the number.
  it.each([
    ['₹ 250 chai', 250, 'chai'], ['rs250 chai', 250, 'chai'], ['RS 250 chai', 250, 'chai'],
    ['INR 250 chai', 250, 'chai'], ['250rs chai', 250, 'chai'], ['250 Rs. chai', 250, 'chai'],
    ['250₹ chai', 250, 'chai'], ['chai ₹250', 250, 'chai'], ['chai rs. 250', 250, 'chai'],
    ['Rs.250 chai', 250, 'chai'], ['chai rs.250', 250, 'chai'], ['INR.250 chai', 250, 'chai'], ['250 inr. chai', 250, 'chai'], ['चाय.250', 250, 'चाय.'],
    ['500/- auto', 500, 'auto'], ['auto 500/-', 500, 'auto'], ['auto 500/- station', 500, 'auto station'],
  ])('leaves the rupee mark out of the words: %s', (line, amount, words) =>
    expect(parseNoteLine(line)).toEqual({ amount, words }));

  // A word that only contains those letters keeps them.
  it.each([
    ['bars 250', 250, 'bars'], ['250 rsvp dinner', 250, 'rsvp dinner'], ['dinner 250', 250, 'dinner'],
    ['250 inria fees', 250, 'inria fees'],
  ])('keeps a word that only looks like the rupee mark: %s', (line, amount, words) =>
    expect(parseNoteLine(line)).toEqual({ amount, words }));

  // Punctuation left beside the hole where the number was is not words either.
  it.each([
    ['250, chai', 250, 'chai'], ['250. chai', 250, 'chai'], ['250 - chai', 250, 'chai'],
    ['chai - 250', 250, 'chai'], ['chai: 250', 250, 'chai'], ['-250 chai', 250, 'chai'],
    ['chai, samosa 60', 60, 'chai, samosa'], ['#lunch 120', 120, '#lunch'], ['120 (lunch)', 120, '(lunch)'],
    ['250,chai', 250, 'chai'], ['250-chai', 250, 'chai'], ['chai-250', 250, 'chai'], ['250.chai', 250, 'chai'],
    ['250 .net course', 250, '.net course'], ['.net course 250', 250, '.net course'], ['co. 250', 250, 'co.'],
  ])('tidies the edges of the words: %s', (line, amount, words) =>
    expect(parseNoteLine(line)).toEqual({ amount, words }));

  // Decimals and thousands, the ways people type them.
  it.each([
    ['1,200.50 petrol', 1200.5, 'petrol'], ['10,00,000 flat', 1000000, 'flat'], ['250,000 car', 250000, 'car'],
    ['99999999.99 x', NOTE_MAX_AMOUNT, 'x'], ['0.01 x', 0.01, 'x'], ['.5 toffee', 0.5, 'toffee'],
    ['250.00 chai', 250, 'chai'], ['0250 chai', 250, 'chai'], ['250.000 chai', 250, 'chai'], ['0.5k x', 500, 'x'],
    ['Paid rs 250 to Ram', 250, 'Paid to Ram'], ['Mrs Rao 250', 250, 'Mrs Rao'],
  ])('reads the amount in %s', (line, amount, words) => expect(parseNoteLine(line)).toEqual({ amount, words }));

  // "2k" means two thousand. Saved as 2 it would be a wrong amount nobody typed.
  it.each([
    ['2k rent', 2000, 'rent'], ['1.5K petrol', 1500, 'petrol'], ['rent 12k', 12000, 'rent'], ['₹2k rent', 2000, 'rent'],
    ['2 k rent', 2, 'k rent'], ['2kg atta', 2, 'kg atta'], ['2km auto', 2, 'km auto'],
  ])('reads a k straight after the number as thousands: %s', (line, amount, words) =>
    expect(parseNoteLine(line)).toEqual({ amount, words }));

  // A comma that is not a thousands comma: 12,5 may be twelve and a half or 125. Not guessed.
  it.each(['12,5 tea', '1,2,3 x', '1,2000 x', '2026,12 x', '99999999.999 x', '100000k x', '1.2345678k x', '0.004 x', '0k x'])(
    'refuses %s', (line) => expect(parseNoteLine(line)).toBeNull());

  it('reads only the first number, however many follow', () => {
    expect(parseNoteLine('30 chai 20 biscuit 10')).toEqual({ amount: 30, words: 'chai 20 biscuit 10' });
  });

  it('turns a line break or a tab into one space', () => {
    expect(parseNoteLine('250\nchai\t\twith  Ravi')).toEqual({ amount: 250, words: 'chai with Ravi' });
  });

  it('cuts the words to 140 characters', () => {
    const long = 'a'.repeat(200);
    expect(parseNoteLine(`250 ${long}`)).toEqual({ amount: 250, words: 'a'.repeat(NOTE_MAX_WORDS) });
  });

  it('counts a character outside the basic plane as one, as the server does, and never cuts it in half', () => {
    const words = parseNoteLine(`250 ${'😀'.repeat(150)}`)!.words;
    expect(Array.from(words)).toHaveLength(NOTE_MAX_WORDS);
    expect(words).toBe('😀'.repeat(NOTE_MAX_WORDS));
  });

  it('leaves no space at the end after cutting', () => {
    const words = parseNoteLine(`250 ${'a'.repeat(139)} bcd`)!.words;
    expect(words).toBe('a'.repeat(139));
  });

  // The server takes a new date from 366 days back, by its own calendar, which can be a day off the phone's.
  it('says whether a day is one the server still takes for a note: up to 365 days back', () => {
    expect(noteDayStillTaken('2026-12-31', '2026-12-31')).toBe(true);
    expect(noteDayStillTaken('2026-12-30', '2026-12-31')).toBe(true);
    expect(noteDayStillTaken('2025-12-31', '2026-12-31')).toBe(true);
    expect(noteDayStillTaken('2025-12-30', '2026-12-31')).toBe(false);
    expect(noteDayStillTaken('2024-06-01', '2026-12-31')).toBe(false);
    // Through a leap day.
    expect(noteDayStillTaken('2028-03-01', '2029-03-01')).toBe(true);
    expect(noteDayStillTaken('2028-02-29', '2029-03-01')).toBe(false);
  });

  it('says whether the words of a line fit in a note, counted as the server counts', () => {
    expect(noteLineFits(`250 ${'a'.repeat(140)}`)).toBe(true);
    expect(noteLineFits(`250 ${'a'.repeat(141)}`)).toBe(false);
    expect(noteLineFits(`${'a'.repeat(70)} ₹250 ${'a'.repeat(70)}`)).toBe(false);
    expect(noteLineFits(`250 ${'😀'.repeat(140)}`)).toBe(true);
    expect(noteLineFits(`250 ${'😀'.repeat(141)}`)).toBe(false);
    // Spaces that the note would not keep do not count.
    expect(noteLineFits(`250   ${'a'.repeat(140)}   `)).toBe(true);
    // A line that is not a note has no words to run over.
    expect(noteLineFits('a'.repeat(300))).toBe(true);
    expect(noteLineFits('')).toBe(true);
  });

  it('reads Hindi words beside an English number', () => {
    expect(parseNoteLine('250 चाय')).toEqual({ amount: 250, words: 'चाय' });
  });
});

function note(words: string, createdAt: string, id = `${words}-${createdAt}`): QuickNote {
  return { id, amount: 10, words, paidWith: 'BANK', noteDate: createdAt.slice(0, 10), createdAt, removed: false };
}

describe('words used before', () => {
  it('lists words used before, most used first, without blanks or repeats', () => {
    const notes = [
      note('chai', '2026-12-01T10:00:00Z'), note('auto', '2026-12-02T10:00:00Z'), note('', '2026-12-03T10:00:00Z'),
      note('chai', '2026-12-04T10:00:00Z'), note('auto', '2026-12-05T10:00:00Z'), note('auto', '2026-12-06T10:00:00Z'),
      note('milk', '2026-12-07T10:00:00Z'),
    ];
    expect(wordsUsedBefore(notes)).toEqual(['auto', 'chai', 'milk']);
  });

  it('puts the newer one first when two were used as often', () => {
    const notes = [note('milk', '2026-12-01T10:00:00Z'), note('bread', '2026-12-09T10:00:00Z'), note('eggs', '2026-12-05T10:00:00Z')];
    expect(wordsUsedBefore(notes)).toEqual(['bread', 'eggs', 'milk']);
  });

  it('counts Chai and chai as one, spelled the way it was last typed', () => {
    const notes = [note('chai', '2026-12-01T10:00:00Z'), note('Chai', '2026-12-02T10:00:00Z'), note('auto', '2026-12-03T10:00:00Z')];
    expect(wordsUsedBefore(notes)).toEqual(['Chai', 'auto']);
  });

  it('gives six unless told otherwise, and none for no notes', () => {
    const notes = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map((w, i) => note(w, `2026-12-0${i + 1}T10:00:00Z`));
    expect(wordsUsedBefore(notes)).toEqual(['h', 'g', 'f', 'e', 'd', 'c']);
    expect(wordsUsedBefore(notes, 2)).toEqual(['h', 'g']);
    expect(wordsUsedBefore(notes, 0)).toEqual([]);
    expect(wordsUsedBefore([])).toEqual([]);
  });

  it('does not change the list it was given', () => {
    const notes = [note('b', '2026-12-01T10:00:00Z'), note('a', '2026-12-02T10:00:00Z')];
    wordsUsedBefore(notes);
    expect(notes.map((n) => n.words)).toEqual(['b', 'a']);
  });
});

describe('the line under the total', () => {
  it('says "in 1 note" and "in 3 notes"', () => {
    expect(notesTotalLine(1)).toBe('in 1 note, outside your proven total');
    expect(notesTotalLine(3)).toBe('in 3 notes, outside your proven total');
    expect(notesTotalLine(0)).toBe('in 0 notes, outside your proven total');
    expect(notesTotalLine(1000)).toBe('in 1,000 notes, outside your proven total');
  });
});

describe('the date a note gets', () => {
  // A stand-in for one moment seen two ways, so the test does not depend on where it is run: setting a
  // time zone inside a test does not reach the clock here.
  function moment(local: [number, number, number], utc: string): Date {
    return {
      getFullYear: () => local[0], getMonth: () => local[1] - 1, getDate: () => local[2],
      getUTCFullYear: () => Number(utc.slice(0, 4)), getUTCMonth: () => Number(utc.slice(5, 7)) - 1,
      getUTCDate: () => Number(utc.slice(8, 10)), toISOString: () => `${utc}T19:00:00.000Z`,
    } as unknown as Date;
  }

  it('uses the phone\'s own date, not UTC, just after midnight in India', () => {
    expect(todayForNote(moment([2027, 1, 1], '2026-12-31'))).toBe('2027-01-01');
  });

  it('uses the phone\'s own date late in the evening west of UTC', () => {
    expect(todayForNote(moment([2026, 12, 31], '2027-01-01'))).toBe('2026-12-31');
  });

  it('reads a real clock by its local day, with two digits for month and day', () => {
    expect(todayForNote(new Date(2027, 0, 1, 0, 30))).toBe('2027-01-01');
    expect(todayForNote(new Date(2026, 11, 31, 23, 30))).toBe('2026-12-31');
    expect(todayForNote(new Date(2026, 2, 5, 12, 0))).toBe('2026-03-05');
  });

  it('gives today when not told the time', () => {
    expect(todayForNote()).toBe(todayForNote(new Date()));
  });
});

describe('a note amount as it is shown', () => {
  it.each([
    [250, '₹250'], [1200, '₹1,200'], [120000, '₹1,20,000'], [12.5, '₹12.50'], [0.01, '₹0.01'], [250.05, '₹250.05'],
    [NOTE_MAX_AMOUNT, '₹9,99,99,999.99'],
  ])('shows %s as %s', (amount, label) => expect(noteAmountLabel(amount)).toBe(label));

  it('never rounds paise away, since a note is checked against what was paid', () => {
    expect(noteAmountLabel(250.5)).toBe('₹250.50');
    expect(noteAmountLabel(999.99)).toBe('₹999.99');
  });
});

describe('the day a note is filed under', () => {
  it.each([
    ['2026-12-31', 'Today'], ['2026-12-30', 'Yesterday'], ['2026-12-29', '29 Dec'], ['2026-01-01', '1 Jan'],
    ['2026-09-05', '5 Sep'], ['2025-12-31', '31 Dec 2025'], ['2027-01-01', '1 Jan 2027'],
  ])('files %s under %s on 31 December 2026', (day, label) => expect(noteDayLabel(day, '2026-12-31')).toBe(label));

  it('knows yesterday across a month, a year and a leap day', () => {
    expect(noteDayLabel('2026-12-31', '2027-01-01')).toBe('Yesterday');
    expect(noteDayLabel('2026-11-30', '2026-12-01')).toBe('Yesterday');
    expect(noteDayLabel('2028-02-29', '2028-03-01')).toBe('Yesterday');
  });
});

describe('notes grouped by day', () => {
  const made = (id: string, noteDate: string, createdAt: string): QuickNote => (
    { id, amount: 10, words: id, paidWith: 'BANK', noteDate, createdAt, removed: false }
  );

  it('puts the newest day first and, within a day, the note written last first', () => {
    const days = notesByDay([
      made('old', '2026-12-28', '2026-12-28T05:00:00Z'), made('morning', '2026-12-31', '2026-12-31T03:00:00Z'),
      made('yesterday', '2026-12-30', '2026-12-31T09:00:00Z'), made('evening', '2026-12-31', '2026-12-31T12:00:00Z'),
    ], '2026-12-31');
    expect(days.map((day) => [day.title, day.data.map((n) => n.id)])).toEqual([
      ['Today', ['evening', 'morning']], ['Yesterday', ['yesterday']], ['28 Dec', ['old']],
    ]);
    expect(days.map((day) => day.key)).toEqual(['2026-12-31', '2026-12-30', '2026-12-28']);
  });

  it('is empty with no notes, and leaves the list it was given as it was', () => {
    expect(notesByDay([], '2026-12-31')).toEqual([]);
    const given = [made('a', '2026-12-01', '2026-12-01T05:00:00Z'), made('b', '2026-12-31', '2026-12-31T05:00:00Z')];
    notesByDay(given, '2026-12-31');
    expect(given.map((n) => n.id)).toEqual(['a', 'b']);
  });
});

describe('an amount typed on its own, when a note is changed', () => {
  it.each([
    ['250', 250], [' 1,200 ', 1200], ['1,20,000', 120000], ['₹80', 80], ['12.5', 12.5], ['2k', 2000], ['99999999.99', NOTE_MAX_AMOUNT],
  ])('reads %s', (typed, amount) => expect(readNoteAmount(typed)).toBe(amount));

  it.each([[''], ['  '], ['0'], ['0.00'], ['abc'], ['250 chai'], ['chai 250'], ['12.345'], ['12,5'], ['100000000'], ['-5'], ['5 5']])(
    'has no amount for "%s"', (typed) => expect(readNoteAmount(typed)).toBeNull(),
  );

  // Made only of digits, commas and points, yet more than one number: the typed line would read a number
  // and keep the rest as words.
  it.each([['1..2'], ['1.2.3'], ['1.2,3'], ['2k.5'], ['1,,2'], ['2kk']])(
    'has no amount for "%s", which is not one number', (typed) => expect(readNoteAmount(typed)).toBeNull(),
  );
});

describe('how a note was paid, in words', () => {
  it('says "Bank or card" and "Cash"', () => {
    expect(paidWithLabel('BANK')).toBe('Bank or card');
    expect(paidWithLabel('CASH')).toBe('Cash');
  });
});

describe('whether the words fit', () => {
  it('takes 140 characters after trimming, counting a character once whatever it takes to store', () => {
    expect(noteWordsFit('')).toBe(true);
    expect(noteWordsFit('क'.repeat(NOTE_MAX_WORDS))).toBe(true);
    expect(noteWordsFit(`  ${'a'.repeat(NOTE_MAX_WORDS)}  `)).toBe(true);
    expect(noteWordsFit('😀'.repeat(NOTE_MAX_WORDS))).toBe(true);
    expect(noteWordsFit('a'.repeat(NOTE_MAX_WORDS + 1))).toBe(false);
    expect(noteWordsFit('😀'.repeat(NOTE_MAX_WORDS + 1))).toBe(false);
  });
});
