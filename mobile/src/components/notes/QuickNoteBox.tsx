import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Keyboard, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, View, type ScrollViewInstance } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useQueryClient } from '@tanstack/react-query';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { notesApi, type PaidWith, type QuickNote } from '../../api/endpoints';
import { useAppCovered, useLaunchCovering, useSheetOverApp } from '../AppModal';
import { GlassScreen } from '../GlassScreen';
import { BIG_TEXT_MAX_SCALE } from '../moneyFlow/HeroText';
import { TextInput, type TextBox } from '../TextInput';
import { noteRefusal as refusal } from './noteRefusal';
import { PaidWithChoice } from './PaidWithChoice';
import { NOTES_QUERY_KEY, useNotes, useQuickNotesOn } from './useQuickNotes';
import { hapticSelection, hapticSuccess } from '../../lib/haptics';
import { newIdempotencyKey } from '../../lib/idempotencyKey';
import { reportTransportFailure, requestStartedAt } from '../../lib/monitoring';
import { noteAmountLabel, noteDayLabel, noteDayStillTaken, noteLineFits, parseNoteLine, todayForNote, wordsUsedBefore } from '../../lib/quickNote';
import { DRAFT_MAX_TEXT, forgetUnsent, keepUnsent, loadDraft, loadUnsent, saveDraft, UNSENT_MAX, type UnsentNote } from '../../lib/quickNoteDraft';
import { usePreventScreenCapture } from '../../lib/screenCapture';
import { useKeyboardVisible } from '../../lib/useKeyboardVisible';
import { radius, spacing, typography, useTheme } from '../../theme';

const NOT_SAVED = 'Not saved. Your note is still here. Try again.';
const GO_FIRST = 'Not saved. Your note is still here. The notes above go first.';
const NOT_REMOVED = 'Not removed. Try again.';
/** In front of the lock the lines that go first cannot be seen, so the box says what will help. */
const UNLOCK_FIRST = 'Not saved. Unlock Fynora and try again.';
/** How many of this visit's saves stay on screen with their Undo. */
const SAVED_LINES = 2;

/** One save of this visit: the note the server kept, and the line as it was typed. */
interface SavedLine { note: QuickNote; line: string; paidWith: PaidWith }
/**
 * A line that has left the box and is not a note yet: on its way to the server, or refused and waiting
 * for "Try again". It carries the key it is sent under and the day it was typed, and is kept on the phone
 * (quickNoteDraft) until the server has it, so sending it again, now or the next time the screen opens, is
 * the same save and never a second note.
 */
interface WaitingLine extends UnsentNote {
  amount: number;
  words: string;
  failed: boolean;
  /** Kept from before, and being sent from the box in front of the lock: it is sent and never shown. */
  unseen?: boolean;
}

const lineLabel = (amount: number, words: string) => `${noteAmountLabel(amount)} ${words}`.trim();

const savedLabel = (note: QuickNote) => lineLabel(note.amount, note.words);

/** Whether the note the server has is not the line as it is being sent now. */
const differs = (note: QuickNote, line: WaitingLine) => (
  note.amount !== line.amount || note.words !== line.words || note.paidWith !== line.paidWith || note.noteDate !== line.noteDate
);

/** On Android, when to look whether the keyboard came for the asking (see where it is used). */
const ASKS_AGAIN_AFTER_MS = [400, 1000];

/**
 * Gives the box the keyboard. On Android a box that already holds the focus is not given the keyboard by
 * being asked again: the back button puts the keyboard away and leaves the focus where it was, and after
 * that asking did nothing (seen on an Android emulator, with the keyboard's state read from the system).
 * So there it lets go of the focus first.
 */
function takeKeyboard(box: TextBox | null) {
  if (!box) return;
  if (Platform.OS === 'android' && box.isFocused() && !Keyboard.isVisible()) box.blur();
  box.focus();
}

export interface QuickNoteBoxProps {
  /**
   * Drawn in front of the app lock, for a person who turned on "Write notes without unlocking". The box
   * then writes a note and shows nothing that was kept before: it reads nothing from the server, offers
   * no earlier word, no earlier half-typed line and no way into the app.
   */
  locked?: boolean;
  /** Changes each time the box is opened while already open: it takes the keyboard again. */
  opening?: number;
  /** "Done", "Close", and quick notes turning out to be switched off. */
  onClose: () => void;
  /** To the list of notes. Never offered in front of the lock. */
  onSeeAll?: () => void;
  /** To the page about opening this with Back Tap. Never offered in front of the lock. */
  onOpenFaster?: () => void;
  /** Tells the box each time the screen it sits in has finished sliding in. Answers with how to stop. */
  onSlidIn?: (heard: () => void) => () => void;
  /** Room the tab bar covers at the bottom, when there is one. */
  bottomSpace?: number;
}

/**
 * Quick note: one box, a line like "250 chai", kept as a note and never as a payment
 * (docs/superpowers/specs/2026-12-31-quick-note-design.md). It is the whole of the typing screen
 * (screens/QuickNoteScreen), and, with `locked`, the box the app lock draws in place of its number pad
 * (docs/superpowers/specs/2027-01-02-note-without-unlock-design.md). One component, so a note is read,
 * sent, kept and undone by the same code whichever way the box was reached.
 *
 * What is typed here goes to the server and into the phone's own protected storage, and nowhere else: not
 * into a log, an error report or an event. A failed save is reported by its kind alone.
 */
export function QuickNoteBox({
  locked: inFront = false, opening, onClose, onSeeAll, onOpenFaster, onSlidIn, bottomSpace = 0,
}: QuickNoteBoxProps) {
  usePreventScreenCapture();
  const c = useTheme();
  const insets = useSafeAreaInsets();
  const client = useQueryClient();
  const keyboardUp = useKeyboardVisible();
  // Under the lock, or under a sheet: a sheet is drawn above every screen, and the link can open this
  // screen while one is up (seen on an iPhone simulator: the keyboard rose over the sheet and what was
  // typed went into this box, out of sight). Either way the box waits until the screen can be seen.
  // In front of the lock the box is the top of the screen, and waits only for the launch animation.
  const launching = useLaunchCovering();
  const underLock = useAppCovered();
  const underSheet = useSheetOverApp();
  const covered = inFront ? launching : underLock || underSheet;
  // In front of the lock the plan is not asked for: what the app already knows is used, and a save
  // the server refuses says the rest.
  const { on, known } = useQuickNotesOn(!inFront);
  // Off only once the server has said so. With no signal the box stays: the line is kept for later.
  const off = known && !on;
  const notes = useNotes(on && !inFront);
  // The notes are not used in front of the lock even when the app underneath already has them.
  const earlier = inFront ? undefined : notes.data;

  const [text, setText] = useState('');
  const [paidWith, setPaidWith] = useState<PaidWith>('BANK');
  const [waiting, setWaiting] = useState<WaitingLine[]>([]);
  // The same lines as they are right now, for a press that arrives before the screen has drawn the last one.
  const waitingNow = useRef<WaitingLine[]>([]);
  const unsentWrites = useRef<Promise<void>>(Promise.resolve());
  // Until the lines kept from an earlier visit have been read, the screen does not know how many are
  // waiting, so it takes no new one: the line stays in the box. The phone answers in a moment. There is
  // no going on without its answer: a request reads the session from the same store (api/client), so
  // while the store is silent no line could be sent anyway.
  const [keptRead, setKeptRead] = useState(false);
  const keptReadNow = useRef(false);
  // The keys of the lines that were kept when the screen opened (see where the draft is offered back).
  const keptKeys = useRef<Set<string>>(new Set());
  const [notice, setNotice] = useState<string | null>(null);
  const [saved, setSaved] = useState<SavedLine[]>([]);
  const [savedAny, setSavedAny] = useState(false);
  const [draftRead, setDraftRead] = useState(false);

  const input = useRef<TextBox>(null);
  const scroller = useRef<ScrollViewInstance>(null);
  // What the box holds and how the note is paid right now, not as last drawn. A save reads these: on a
  // busy phone the last letters and Return arrive together, before the screen has drawn the letters.
  const line = useRef('');
  const paid = useRef<PaidWith>('BANK');
  const touched = useRef(false);
  // What the phone's own box holds as far as the app knows (its last report, or what the app last put
  // there), and what it held when it was last asked to empty for a save, while it may not have done so
  // yet. See typedIn.
  const reported = useRef('');
  const unclear = useRef<string | null>(null);
  const sends = useRef<Promise<void>>(Promise.resolve());
  const undoing = useRef(new Set<string>());
  // A line put back into the box by "Edit" keeps its key and its day while it stays as it was: saved
  // again unchanged, it is the same save.
  // `of` is the line as it was given back, or null when that is no longer known (the screen was closed
  // after it had been changed). `edited` is true once it has been changed from what was first sent.
  const attempt = useRef<{ of: string | null; key: string; noteDate: string; edited: boolean } | null>(null);
  // The same, for the screen to draw: the day above the box is that line's day while the box holds it.
  const [givenBack, setGivenBack] = useState<{ of: string | null; noteDate: string } | null>(null);
  const closed = useRef(false);
  const draftWrites = useRef<Promise<void>>(Promise.resolve());

  const showEnd = () => scroller.current?.scrollToEnd({ animated: false });
  // Asked while the keyboard is still rising, the part that scrolls does not move (seen on an iPhone
  // simulator at the largest text size: it stayed at its top). So it is asked again once the keyboard
  // has risen.
  useEffect(() => {
    const risen = Keyboard.addListener('keyboardDidShow', () => scroller.current?.scrollToEnd({ animated: false }));
    return () => risen.remove();
  }, []);

  function write(next: string) {
    line.current = next;
    setText(next);
  }
  function pay(next: PaidWith) {
    paid.current = next;
    setPaidWith(next);
  }
  function wait(change: (lines: WaitingLine[]) => WaitingLine[]) {
    waitingNow.current = change(waitingNow.current);
    setWaiting(waitingNow.current);
  }
  /**
   * Writes one waiting line to the phone, after every earlier write: where the line kept under `inPlaceOf`
   * is, when its key has changed. Only ever this one line. Another box may be open with lines of its own
   * (this one in front of the lock, the typing screen underneath), and those are not this box's to forget.
   */
  function keep({ key, line: typed, paidWith: how, noteDate, edited }: UnsentNote, inPlaceOf?: string) {
    unsentWrites.current = unsentWrites.current
      .then(() => keepUnsent({ key, line: typed, paidWith: how, noteDate, edited }, inPlaceOf))
      .then(() => undefined);
  }
  function forget(key: string) {
    unsentWrites.current = unsentWrites.current.then(() => forgetUnsent(key));
  }
  /** Puts a line into the box from the app's side: a word button, Undo, a line given back. */
  function put(next: string) {
    unclear.current = null;
    reported.current = next;
    write(next);
  }
  /**
   * What the keyboard reports. A phone will not let the app change the box while newer key presses are
   * still on their way to it, so emptying the box at a save can be lost to a key pressed in the same
   * instant. The box then goes on reporting what it held with the new letters on its end, one more with
   * each key. That, and only that, is read as the new letters alone, and the box is asked again, until
   * the phone takes the change. Any other report is what the box really shows.
   */
  function typedIn(next: string) {
    touched.current = true;
    const stale = unclear.current;
    const was = reported.current;
    reported.current = next;
    if (stale !== null && next.length === was.length + 1 && next.startsWith(was)) {
      write(next.slice(stale.length));
      return;
    }
    unclear.current = null;
    write(next);
  }
  function tell(message: string) {
    setNotice(message);
    AccessibilityInfo.announceForAccessibility(message);
  }

  useEffect(() => {
    if (off) onClose();
  }, [off, onClose]);

  // The keyboard comes up with the screen, and again when the screen is opened while already open. Never
  // under the lock, and it goes away when the lock comes down: the screen stays mounted under it, and a
  // box that kept the keyboard would take a PIN typed there as a note.
  //
  // Not asking for the keyboard under the lock is not enough. The Shortcut's link can reach the app a
  // moment before the app locks: the screen opens and takes the keyboard, the lock comes down and puts
  // it away, and then the box has it again with nothing here having asked (seen on an iPhone
  // simulator, about a tenth of a second after the lock, over the lock's own number pad). So under
  // the lock the box cannot be typed in, and hands the keyboard straight back if it is given it.
  const giveBackUnderLock = () => {
    if (covered) input.current?.blur();
  };
  const wasCovered = useRef(covered);
  useEffect(() => {
    const before = wasCovered.current;
    wasCovered.current = covered;
    if (covered) {
      if (!before) input.current?.blur();
      return undefined;
    }
    if (off) return undefined;
    const up = Keyboard.isVisible();
    takeKeyboard(input.current);
    // On Android the keyboard does not always come for the asking. After a lock that came down over
    // this screen with the keyboard up, the box was asked as the lock lifted, counted as focused, and
    // no keyboard came; asked again 0.4 of a second later, it came (seen on an Android emulator). So
    // there it looks again, twice, and asks again if the keyboard still has not come. Once it has come
    // the looking stops, so a person who then puts it away keeps it away. An iPhone brought it for the
    // first asking, and is left alone.
    if (Platform.OS !== 'android' || up) return undefined;
    let came = false;
    const risen = Keyboard.addListener('keyboardDidShow', () => {
      came = true;
    });
    const looks = ASKS_AGAIN_AFTER_MS.map((ms) => setTimeout(() => {
      if (!came && !Keyboard.isVisible()) takeKeyboard(input.current);
    }, ms));
    return () => {
      risen.remove();
      looks.forEach(clearTimeout);
    };
  }, [covered, off, opening]);

  // On Android, asking as the screen opens does not always bring the keyboard: opened from the
  // quick-actions tile, the box counted as focused and no keyboard came; asked again once the screen had
  // finished sliding in, it came (seen on the same emulator). An iPhone brought it the first time, and
  // is left alone.
  const mayType = useRef(false);
  useEffect(() => {
    mayType.current = !covered && !off;
  }, [covered, off]);
  useEffect(() => {
    if (Platform.OS !== 'android' || !onSlidIn) return undefined;
    return onSlidIn(() => {
      if (mayType.current && !Keyboard.isVisible()) takeKeyboard(input.current);
    });
  }, [onSlidIn]);

  // A line left half typed is offered back, unless the person is already typing a new one. Not in front
  // of the lock: that line was typed inside the app, and is neither shown there nor written over. What
  // is typed in front of the lock lives only as long as the box is up.
  useEffect(() => {
    if (inFront) return undefined;
    let gone = false;
    void loadDraft().then((draft) => {
      if (gone) return;
      if (draft && !touched.current) {
        line.current = draft.text;
        reported.current = draft.text;
        setText(draft.text);
        paid.current = draft.paidWith;
        setPaidWith(draft.paidWith);
        // A line "Edit" gave back before the screen was closed: it still goes under the key it had.
        // Not when a kept line still has that key: the phone was closed between taking the line out of
        // the kept ones and keeping it here. The kept one is sent as it is; this one is a line of its own.
        if (draft.given && !keptKeys.current.has(draft.given.key)) {
          const { key, noteDate, changed } = draft.given;
          const of = changed ? null : `${draft.paidWith}\n${draft.text}`;
          attempt.current = { of, key, noteDate, edited: changed };
          setGivenBack({ of, noteDate });
        }
      }
      setDraftRead(true);
    });
    return () => { gone = true; };
  }, [inFront]);

  // Every change is kept, one write after another so an older one can never land last. A blank line
  // clears it. Nothing is written once the screen has gone: signing out clears the line, and a late write
  // must not put it back.
  useEffect(() => {
    if (!draftRead) return;
    const from = attempt.current;
    const given = from
      ? { key: from.key, noteDate: from.noteDate, changed: from.edited || from.of !== `${paidWith}\n${text}` }
      : undefined;
    draftWrites.current = draftWrites.current.then(() => (closed.current ? undefined : saveDraft(text, paidWith, given)));
    // Also when a line stops being one that was given back, so its key is not kept with it any longer.
  }, [draftRead, text, paidWith, givenBack]);
  useEffect(() => {
    closed.current = false;
    return () => { closed.current = true; };
  }, []);

  const parsed = parseNoteLine(text);

  /**
   * Sends one line. It never throws: what happened shows on the screen. `quiet` is for a line kept from an
   * earlier visit and sent again as the screen opens: if it fails again its row says so, and nothing is
   * said aloud.
   */
  async function send(entry: WaitingLine, quiet: boolean) {
    // A line waits its turn behind the one before it, and that one may take half a minute to give up. If
    // the screen has gone by then, the session the line was typed in may have ended too, and a request
    // goes out under whichever session the phone has when it is sent. The end of a session clears every
    // kept line, so a line that is no longer kept is not sent: it is not this session's.
    if (closed.current) {
      await unsentWrites.current;
      if (!(await loadUnsent()).some((kept) => kept.key === entry.key)) return;
    }
    const startedAt = requestStartedAt();
    // The line as it is sent. Its key changes once at most (see below).
    let sending = entry;
    try {
      const body = { amount: entry.amount, words: entry.words, paidWith: entry.paidWith, noteDate: entry.noteDate };
      let note = await notesApi.create({ ...body, idempotencyKey: sending.key });
      // A line given back by "Edit" and changed went under the key it had. "Not saved" can be wrong in one
      // way: the server kept the note and its answer never arrived. The server then answers with that
      // note, as it was first typed, and it is changed to what was typed now, so there is one note and
      // not two.
      if (sending.edited && note.removed) {
        // That note has been removed since. What was typed now is a note of its own, under a key of its
        // own. Not once the screen has gone: the line stays kept as it is, for the next visit.
        if (closed.current) return;
        const under = { ...sending, key: newIdempotencyKey(), edited: false };
        wait((lines) => lines.map((kept) => (kept.key === entry.key ? { ...under, failed: kept.failed } : kept)));
        keep(under, entry.key);
        sending = under;
        note = await notesApi.create({ ...body, idempotencyKey: sending.key });
      } else if (sending.edited && differs(note, sending)) {
        note = await notesApi.update(note.id, body);
      }
      const { key } = sending;
      wait((lines) => lines.filter((kept) => kept.key !== key));
      // Also when the screen has closed meanwhile: forgetting only ever takes away.
      forget(key);
      // A line sent again after its note was removed somewhere else: there is no note, and the person
      // took it away, so nothing is shown.
      if (note.removed) return;
      const made = note;
      void client.invalidateQueries({ queryKey: NOTES_QUERY_KEY });
      // A line from before, sent from in front of the lock: it is saved, and nothing is shown or said.
      if (entry.unseen) return;
      setSaved((lines) => [{ note: made, line: entry.line, paidWith: entry.paidWith }, ...lines].slice(0, SAVED_LINES));
      setSavedAny(true);
      hapticSuccess();
      // Not once the screen has gone: the words of a note are not read out over whatever is there now.
      if (!closed.current) AccessibilityInfo.announceForAccessibility(`Saved ${savedLabel(made)}`);
    } catch (err) {
      reportTransportFailure(err, 'quick-note:save', startedAt);
      const refused = refusal(err);
      // Quick notes switched off since this screen opened: the plan is read again, and the screen closes.
      // In front of the lock the plan is not read, so the box is closed here, back to the lock.
      if (refused?.status === 404) {
        void client.invalidateQueries({ queryKey: ['entitlements'] });
        if (inFront && !closed.current) onClose();
      }
      // The line stays in a row of its own. It does not go back into the box: the next line may already
      // be on its way into it, and the two would run together.
      const { key } = sending;
      wait((lines) => lines.map((kept) => (kept.key === key ? { ...kept, failed: true } : kept)));
      if (!quiet) tell(refused?.reason ? `Not saved. ${refused.reason}` : NOT_SAVED);
    }
  }

  /** One line after another, in the order they were typed. */
  function queue(entry: WaitingLine, quiet = false) {
    sends.current = sends.current.then(() => send(entry, quiet));
  }

  // Lines kept on the phone that this box does not have yet are taken up and sent again. As the screen
  // opens, those are the lines kept from an earlier visit; this is then the first step in its line of
  // writes, so a line saved in the same instant is written after these are read.
  function readKept() {
    unsentWrites.current = unsentWrites.current.then(async () => {
      const kept = await loadUnsent();
      if (closed.current) return;
      const fresh = kept.flatMap((line): WaitingLine[] => {
        const read = parseNoteLine(line.line);
        const here = waitingNow.current.some((now) => now.key === line.key);
        return read && !here ? [{ ...line, amount: read.amount, words: read.words, failed: false, unseen: inFront }] : [];
      });
      wait((lines) => [...fresh, ...lines]);
      fresh.forEach((entry) => queue(entry, true));
      // See where the draft is offered back: whichever of the two is read first, the key is not used twice.
      kept.forEach((line) => keptKeys.current.add(line.key));
      if (attempt.current && keptKeys.current.has(attempt.current.key)) {
        attempt.current = null;
        setGivenBack(null);
      }
      // A kept line that no longer reads as a note is forgotten.
      kept.filter((line) => !parseNoteLine(line.line)).forEach((line) => forget(line.key));
      keptReadNow.current = true;
      setKeptRead(true);
    });
  }
  useEffect(() => {
    readKept();
    // Once, as the screen opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // And again when the app lock lifts off this screen. While it was down, the box in front of the lock
  // may have kept a line it could not send. This screen was open underneath all along and has not heard
  // of it: without this the line would sit unseen until the screen was closed and opened again, and a
  // person who typed it a second time meanwhile would end up with two notes.
  const wasUnderLock = useRef(underLock);
  useEffect(() => {
    const before = wasUnderLock.current;
    wasUnderLock.current = underLock;
    if (before && !underLock && !inFront) readKept();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [underLock, inFront]);

  function save() {
    const typed = line.current;
    const read = parseNoteLine(typed);
    // Words past what a note keeps are not cut off here: the line stays, and the screen says why.
    if (!read || !noteLineFits(typed) || !keptReadNow.current) return;
    // No more may wait than the phone has room for: the line stays in the box, where it is kept too.
    if (waitingNow.current.length >= UNSENT_MAX) {
      tell(inFront ? UNLOCK_FIRST : GO_FIRST);
      return;
    }
    setNotice(null);
    const of = `${paid.current}\n${typed}`;
    const today = todayForNote();
    // A line given back by "Edit" goes under the key it had, changed or not. As it was, it keeps the day
    // it was typed too, while the server still takes that day; changed, it is a note about today.
    const given = attempt.current;
    const asItWas = given !== null && given.of === of;
    const itsDay = given && asItWas && noteDayStillTaken(given.noteDate, today) ? given.noteDate : null;
    attempt.current = null;
    setGivenBack(null);
    const entry: WaitingLine = {
      key: given?.key ?? newIdempotencyKey(), line: typed, paidWith: paid.current, noteDate: itsDay ?? today,
      amount: read.amount, words: read.words, failed: false, edited: given !== null && (given.edited || !asItWas),
    };
    // The box is emptied at the press, not when the server answers: Return leaves the keyboard up, and the
    // next line is often begun before the answer. Emptied later, it would land on the end of this one.
    write('');
    unclear.current = reported.current;
    pay('BANK');
    wait((lines) => [...lines, entry]);
    keep(entry);
    queue(entry);
  }

  const failedNow = (key: string) => waitingNow.current.find((kept) => kept.key === key && kept.failed);

  function tryAgain(key: string) {
    const entry = failedNow(key);
    if (!entry) return;
    setNotice(null);
    wait((lines) => lines.map((kept) => (kept.key === key ? { ...kept, failed: false } : kept)));
    queue({ ...entry, failed: false });
  }

  /** Puts a line that was not saved back into an empty box, as it was paid, to change it or to drop it. */
  function edit(key: string) {
    const entry = failedNow(key);
    if (!entry || line.current.trim()) return;
    touched.current = true;
    setNotice(null);
    wait((lines) => lines.filter((kept) => kept.key !== key));
    forget(key);
    put(entry.line);
    pay(entry.paidWith);
    attempt.current = { of: `${entry.paidWith}\n${entry.line}`, key, noteDate: entry.noteDate, edited: entry.edited === true };
    setGivenBack({ of: attempt.current.of, noteDate: entry.noteDate });
  }

  async function undo(entry: SavedLine) {
    const { id } = entry.note;
    if (undoing.current.has(id)) return;
    undoing.current.add(id);
    setNotice(null);
    try {
      await notesApi.remove(id).catch((err: unknown) => {
        // The server no longer has it, which is what Undo asked for.
        if (refusal(err)?.status !== 404) throw err;
      });
      setSaved((lines) => lines.filter((kept) => kept.note.id !== id));
      if (!line.current.trim()) {
        put(entry.line);
        pay(entry.paidWith);
      }
      void client.invalidateQueries({ queryKey: NOTES_QUERY_KEY });
    } catch (err) {
      reportTransportFailure(err, 'quick-note:undo');
      tell(NOT_REMOVED);
    } finally {
      undoing.current.delete(id);
    }
  }

  function addWord(word: string) {
    touched.current = true;
    const now = line.current;
    const next = now.trim() ? `${now.trimEnd()} ${word}` : word;
    // The box takes no more than this, and the kept line is cut there: a word that does not fit is not added.
    if (next.length <= DRAFT_MAX_TEXT) put(next);
  }

  function choose(next: PaidWith) {
    if (next === paid.current) return;
    touched.current = true;
    hapticSelection();
    pay(next);
  }

  if (off) return <GlassScreen style={styles.screen}>{null}</GlassScreen>;

  const fits = noteLineFits(text);
  const canSave = parsed !== null && fits && keptRead;
  // A line given back by "Edit" and not changed since is saved under the day it was typed, so that is
  // the day shown. Anything else typed here is a note about today.
  const today = todayForNote();
  const itsDay = givenBack && givenBack.of === `${paidWith}\n${text}` && noteDayStillTaken(givenBack.noteDate, today);
  const day = itsDay ? noteDayLabel(givenBack.noteDate, today) : 'Today';
  const boxInUse = text.trim() !== '';
  const words = wordsUsedBefore(earlier?.notes ?? []);
  const shown = waiting.filter((entry) => !entry.unseen);

  return (
    <GlassScreen style={[styles.screen, { paddingTop: insets.top }]}>
      <KeyboardAvoidingView style={styles.screen} behavior="padding">
        <View style={styles.head}>
          <Text accessibilityRole="header" numberOfLines={1} maxFontSizeMultiplier={BIG_TEXT_MAX_SCALE} style={[typography.numberM, styles.title, { color: c.ink }]}>Quick note</Text>
          {/* In front of the lock there is always "Done": it is the only way back, and it leads to the lock. */}
          {savedAny || inFront ? (
            <Pressable onPress={onClose} style={styles.headButton} accessibilityRole="button" accessibilityLabel="Done">
              <Text maxFontSizeMultiplier={1.4} style={[typography.labelM, styles.done, { color: c.ink }]}>Done</Text>
            </Pressable>
          ) : (
            <Pressable onPress={onClose} style={styles.headButton} accessibilityRole="button" accessibilityLabel="Close">
              <Ionicons name="close" size={24} color={c.ink} />
            </Pressable>
          )}
        </View>
        {inFront ? (
          <View style={[styles.lockedBadge, { backgroundColor: c.ink }]}>
            <Ionicons name="lock-closed" size={14} color={c.bg} />
            <Text maxFontSizeMultiplier={1.4} style={[typography.labelM, styles.lockedLabel, { color: c.bg }]}>Fynora is locked</Text>
          </View>
        ) : null}

        {/* Only what is above the box scrolls. The box, its button and the line under it stay put just
            above the keyboard: in one scrolling page, a very large text size pushed the box under the
            keyboard. When this part does not fit, its end shows: how the note is paid and the words used
            before matter more than the read-out, which repeats the box. */}
        <ScrollView
          ref={scroller}
          testID="quick-note-scrolls"
          style={styles.screen}
          contentContainerStyle={styles.content}
          // Both when what it holds changes and when the keyboard changes the room it has.
          onContentSizeChange={showEnd}
          onLayout={showEnd}
          // A tap on Cash or a word must do its work, not only put the keyboard away.
          keyboardShouldPersistTaps="handled"
        >
          <View style={styles.read}>
            {parsed ? (
              <>
                <Text style={[typography.display, styles.readText, { color: c.ink }]} numberOfLines={1} adjustsFontSizeToFit maxFontSizeMultiplier={BIG_TEXT_MAX_SCALE}>
                  {noteAmountLabel(parsed.amount)}
                </Text>
                {parsed.words ? (
                  <Text style={[typography.labelM, styles.readWords, styles.readText, { color: c.ink }]} numberOfLines={3}>{parsed.words}</Text>
                ) : null}
                <Text style={[typography.bodyM, styles.readText, { color: c.mutedInk }]}>{day}</Text>
                {fits ? null : (
                  <Text accessibilityRole="alert" style={[typography.bodyM, styles.readText, { color: c.dangerInk }]}>Use 140 characters or fewer.</Text>
                )}
              </>
            ) : null}
          </View>

          {saved.map((entry) => (
            <View key={entry.note.id} style={[styles.saved, { backgroundColor: c.successBg }]}>
              <Ionicons name="checkmark" size={18} color={c.successInk} />
              <Text style={[typography.labelM, styles.savedText, { color: c.successInk }]} numberOfLines={2}>{`Saved ${savedLabel(entry.note)}`}</Text>
              <Pressable
                onPress={() => void undo(entry)}
                style={styles.undo}
                accessibilityRole="button"
                accessibilityLabel={`Undo ${savedLabel(entry.note)}`}
              >
                <Text style={[typography.labelM, styles.undoLabel, { color: c.successInk }]}>Undo</Text>
              </Pressable>
            </View>
          ))}

          {shown.map((entry) => (entry.failed ? (
            <View key={entry.key} style={[styles.saved, { backgroundColor: c.dangerBg }]}>
              <Ionicons name="alert-circle-outline" size={18} color={c.dangerInk} />
              <Text style={[typography.labelM, styles.savedText, { color: c.dangerInk }]} numberOfLines={2}>{`Not saved ${lineLabel(entry.amount, entry.words)}`}</Text>
              <Pressable
                onPress={() => edit(entry.key)}
                disabled={boxInUse}
                style={[styles.undo, boxInUse ? styles.dim : null]}
                accessibilityRole="button"
                accessibilityLabel={`Edit, ${lineLabel(entry.amount, entry.words)}`}
              >
                <Text style={[typography.labelM, styles.undoLabel, { color: c.dangerInk }]}>Edit</Text>
              </Pressable>
              <Pressable
                onPress={() => tryAgain(entry.key)}
                style={styles.undo}
                accessibilityRole="button"
                accessibilityLabel={`Try again, ${lineLabel(entry.amount, entry.words)}`}
              >
                <Text style={[typography.labelM, styles.undoLabel, { color: c.dangerInk }]}>Try again</Text>
              </Pressable>
            </View>
          ) : (
            <View key={entry.key} style={[styles.saved, styles.onItsWay, { backgroundColor: c.inputBg, borderColor: c.border }]}>
              <Ionicons name="time-outline" size={18} color={c.mutedInk} />
              <Text style={[typography.labelM, styles.savedText, { color: c.mutedInk }]} numberOfLines={2}>{`Saving ${lineLabel(entry.amount, entry.words)}`}</Text>
            </View>
          )))}

          <PaidWithChoice value={paidWith} onChange={choose} />

          {words.length > 0 ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" style={styles.wordRow} contentContainerStyle={styles.words}>
              {words.map((word) => (
                <Pressable
                  key={word}
                  onPress={() => addWord(word)}
                  style={[styles.word, { borderColor: c.border, backgroundColor: c.inputBg }]}
                  accessibilityRole="button"
                  accessibilityLabel={`Add ${word}`}
                >
                  <Text style={[typography.bodyM, styles.wordLabel, { color: c.ink }]} numberOfLines={1}>{word}</Text>
                </Pressable>
              ))}
            </ScrollView>
          ) : null}
        </ScrollView>

        <View style={[styles.bottom, { paddingBottom: keyboardUp ? spacing.sm : Math.max(bottomSpace, insets.bottom) + spacing.md }]}>
          <View style={styles.boxRow}>
            <TextInput
              ref={input}
              editable={!covered}
              onFocus={giveBackUnderLock}
              value={text}
              onChangeText={typedIn}
              onSubmitEditing={save}
              // Return saves and the keyboard stays, ready for the next line.
              submitBehavior="submit"
              returnKeyType="done"
              placeholder="250 chai"
              placeholderTextColor={c.mutedInk}
              maxLength={DRAFT_MAX_TEXT}
              autoCorrect={false}
              style={[typography.labelM, styles.box, { borderColor: c.primary, backgroundColor: c.inputBg, color: c.ink }]}
              accessibilityLabel="Amount first, then a few words"
            />
            <Pressable
              onPress={save}
              disabled={!canSave}
              style={[styles.save, { backgroundColor: c.primary, opacity: canSave ? 1 : 0.4 }]}
              accessibilityRole="button"
              accessibilityLabel="Save note"
            >
              <Ionicons name="arrow-up" size={24} color={c.onPrimary} />
            </Pressable>
          </View>

          {notice ? (
            <Text accessibilityRole="alert" style={[typography.bodyM, styles.notice, { color: c.dangerInk }]}>{notice}</Text>
          ) : null}
          <Text maxFontSizeMultiplier={BIG_TEXT_MAX_SCALE} style={[typography.bodyS, styles.foot, { color: c.mutedInk }]}>A note, not a payment. Your totals do not change.</Text>
          {inFront ? (
            <Text maxFontSizeMultiplier={BIG_TEXT_MAX_SCALE} style={[typography.bodyS, styles.foot, { color: c.mutedInk }]}>You can only write a note here. Done shows the lock.</Text>
          ) : (
            // Opening a page inside the tabs closes this screen, which sits over them. "See all" only once
            // there is a note to see: one saved in this visit counts before the notes have been read again.
            <View testID="quick-note-links" style={styles.links}>
              {savedAny || (earlier?.count ?? 0) > 0 ? (
                <Pressable onPress={onSeeAll} hitSlop={10} accessibilityRole="button" accessibilityLabel="See all">
                  <Text maxFontSizeMultiplier={1.4} style={[typography.labelM, styles.undoLabel, { color: c.ink }]}>See all</Text>
                </Pressable>
              ) : null}
              {/* Back Tap is an iPhone setting, so the page that explains it is offered there only. */}
              {Platform.OS === 'ios' ? (
                <Pressable onPress={onOpenFaster} hitSlop={10} accessibilityRole="button" accessibilityLabel="Open this faster">
                  <Text maxFontSizeMultiplier={1.4} style={[typography.labelM, styles.undoLabel, { color: c.ink }]}>Open this faster</Text>
                </Pressable>
              ) : null}
            </View>
          )}
        </View>
      </KeyboardAvoidingView>
    </GlassScreen>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  head: { flexDirection: 'row', alignItems: 'center', minHeight: 52, paddingLeft: spacing.ml, paddingRight: spacing.sm },
  title: { flex: 1 },
  headButton: { minWidth: 44, height: 44, paddingHorizontal: spacing.sm, alignItems: 'center', justifyContent: 'center' },
  done: { fontSize: 16, lineHeight: 22 },
  lockedBadge: {
    alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 34,
    marginLeft: spacing.ml, marginBottom: spacing.sm, paddingHorizontal: spacing.ms, borderRadius: 999,
  },
  lockedLabel: { fontSize: 14 },
  content: { flexGrow: 1, paddingHorizontal: spacing.ml, paddingBottom: spacing.ms, gap: spacing.ms },
  bottom: { paddingHorizontal: spacing.ml, gap: spacing.ms },
  read: { flexGrow: 1, minHeight: 96, alignItems: 'center', justifyContent: 'center', gap: spacing.xs },
  readText: { textAlign: 'center', maxWidth: '100%' },
  readWords: { fontSize: 20, lineHeight: 26 },
  saved: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 48, borderRadius: radius.xl,
    paddingLeft: spacing.ms, paddingRight: spacing.xs, paddingVertical: spacing.xs,
  },
  savedText: { flex: 1, fontSize: 15 },
  onItsWay: { borderWidth: 1, paddingRight: spacing.ms },
  undo: { height: 44, paddingHorizontal: spacing.ms, justifyContent: 'center' },
  undoLabel: { textDecorationLine: 'underline' },
  dim: { opacity: 0.4 },
  // A scroll view takes any room going spare. This row must not: it would stretch its buttons to fill
  // the page when the keyboard is down.
  wordRow: { flexGrow: 0 },
  words: { gap: spacing.sm, alignItems: 'center' },
  word: { minHeight: 44, maxWidth: 220, paddingHorizontal: spacing.md, borderRadius: 999, borderWidth: 1, justifyContent: 'center' },
  wordLabel: { fontSize: 15 },
  boxRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  box: {
    flex: 1, minHeight: 58, borderWidth: 1.5, borderRadius: radius.xxl, paddingHorizontal: spacing.md,
    fontSize: 20, lineHeight: 26,
  },
  save: { width: 58, height: 58, borderRadius: 29, alignItems: 'center', justifyContent: 'center' },
  notice: { textAlign: 'center' },
  links: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', columnGap: spacing.lg, rowGap: spacing.sm },
  foot: { textAlign: 'center' },
});
