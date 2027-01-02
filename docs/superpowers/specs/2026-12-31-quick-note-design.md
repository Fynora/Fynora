# Quick note: design

Date: 31 December 2026. Status: approved by Sid on 31 December 2026, with mock-up version 2.
The server part of step 1 is built and merged (same day). Of the phone part, two pieces are built: reading the typed line, the half-typed text and the server calls; and the typing screen. Nothing in the app opens the typing screen yet: the list, the card on Home and the link come next. Build plan for step 1: `docs/superpowers/plans/2026-12-31-quick-note.md`; the
calls made while planning (a server switch, the label shown in step 1, the 45-day question moving
to step 2) are listed at its top.

## 1. What it is

A person opens Fynora with one tap, types one line such as `250 chai`, and saves. Fynora keeps it
as a **note**. A note is not a payment. It never changes a proven total or an account balance.
When a statement arrives, Fynora offers to join the note to the bank's own row, so the row carries
the person's words.

Why: people forget what a payment was for by the time the statement arrives, and cash never shows
on a statement at all. A note keeps that memory at the moment of paying, without breaking the rule
that amounts are shown only when a statement proves them.

## 2. What the person sees

Typing screen (opens straight from the link, after the app lock; rule 8 has the one exception):

```
  Quick note                              X
  +--------------------------------------+
  | 250 chai                             |
  +--------------------------------------+
  Rs 250 . chai . today

  ( Bank or card )   ( Cash )

  [ Save note ]

  A note, not a payment. Your totals do not change.
```

The typing screen shows the amount large as it is typed, with the words under it. Words used
before appear as buttons that add the word with one tap. The Return key saves.

After saving, the person stays on the typing screen, ready for the next note:

```
  [ok] Saved Rs 250 chai            Undo
```

"Done" closes the screen. There is no separate "Saved" screen.

Mock-up (version 2): https://claude.ai/artifact/AXcmHHytpKKELCrjCChm2M

Notes list (a "Your notes" card on the dashboard opens it):

```
  Your notes
  Today      Rs 250   chai            Waiting for statement
  Today      Rs 80    auto            Cash
  28 Dec     Rs 1,200 petrol          Joined to a bank payment
```

After a statement is imported (step 2 only):

```
  2 notes may belong to these payments

  Rs 250 chai (30 Dec)
  = Rs 250, 30 Dec, UPI ... TEA STALL ?
  [ Yes, same payment ]   [ No ]
```

## 3. Rules

1. A note is stored on its own. It is never a payment, and no total, report, balance or budget
   reads it.
2. The only sum of notes is shown inside the notes area, and is labelled as outside the proven
   total. It leaves out notes already joined to a bank payment, because that money is then in
   the proven total. A note not yet proven has a dashed edge; a joined one has a solid edge.
3. No account is needed to write a note. A person with no statement yet can use it.
4. A note is joined to a bank row only when the person says yes. Fynora never joins silently.
5. Fynora suggests a join only when exactly one bank row has the same amount within three days
   of the note. Two possible rows, or none: no suggestion, the note keeps waiting.
6. When joined, the note's words become the row's note. The bank's own description, amount and
   date are not changed. The join can be undone.
7. A cash note is never matched to a bank row and is shown apart, as the person's own record.
8. The link carries no information. It only opens the typing screen, and only after the app lock.
   One exception, added on 2 January 2027 and off until the person turns it on: with "Write notes
   without unlocking" on, a link that arrives at the lock screen opens a box for writing a note in
   front of the lock. The box shows nothing saved before and leads nowhere but back to the lock
   (`docs/superpowers/specs/2027-01-02-note-without-unlock-design.md`).

## 4. Ways considered

- **A. Notes as their own record (picked).** A new, separate store for notes. Nothing that adds
  up money can read it by accident. Costs one new server table and its own screens.
- **B. Notes as typed payments marked "not confirmed".** Reuses today's typed payment. Rejected:
  today a typed payment changes the account balance, and every total and report would need a new
  exception. One missed place gives a wrong money figure.
- **C. Notes kept only on the phone.** Cheapest, no server work. Rejected: lost when the app is
  reinstalled, cannot be joined to statement rows, and use cannot be counted.

## 5. Two steps, with a stop between them

**Step 1: write and see notes.** Typing screen, notes list, edit and delete, the link, a short
"set up Back Tap" help page for iPhone, a "Quick note" row in the dashboard quick actions on
iPhone and Android. Server part first, then the phone part. The phone part needs a store build.

**Stop and count.** Four weeks after the store build is live, count how many customers wrote
notes, and on how many different days. If fewer than three customers wrote notes on two or more
days, stop here.

**Step 2: join notes to statement rows.** Only if the count says go. The suggestion screen after
an import, the yes or no answer, undo.

## 6. Calls I made (change any of them)

- The first number in the line is the amount. The rest is the words. No number: cannot save.
  Three readings were added while building the phone part, so a line is never saved with an amount nobody
  typed: `2k` is 2,000; a comma that is not a thousands comma (`12,5`) means no amount; a point that opens
  the line (`.5`) belongs to the number. A rupee mark (`₹`, `Rs`, `INR`, `/-`) and punctuation left beside
  the number are not part of the words.
- Half-typed text belongs to the account that typed it: it is cleared at sign-out and when a session expires.
- Date is today. It can be changed later from the list.
- "Bank or card" is chosen by default. One tap changes it to Cash. After a save the choice goes back to
  "Bank or card", so every note starts the same way.
- The typing screen shows its box before the server has said whether quick notes are on, and closes only when
  the server says they are off. With no signal the box stays and the line is kept on the phone; it cannot be
  saved until the phone is online again.
- The box empties when "Save note" or Return is pressed, not when the server answers, and the line shows as
  "Saving ₹250 chai" until it does. Return keeps the keyboard up, so the next line is often begun before the
  answer; emptied later, the box would run the two lines together into one note. Seen on an iPhone simulator.
- A line that could not be saved does not go back into the box, for the same reason. It waits in a row of its
  own, "Not saved ₹250 chai", with "Try again" and "Edit". "Try again" is the same save, so a save that did
  reach the server is not made twice. "Edit" puts the line back into an empty box; saved again unchanged it is
  still the same save, and changed in any way it is a new one.
- A line is kept on the phone from the press until the server has it, in the phone's encrypted store, and is
  sent again when the typing screen next opens. So a note typed with no signal, or just before the app is
  closed, is not lost. At most three lines wait at once; a fourth stays in the box until one of them is saved.
  A line sent a day late keeps the day it was typed. These lines are cleared at sign-out with the half-typed
  text.
- The typing screen is an ordinary page that rises from the bottom, not a sheet presented by the phone. A
  sheet of the phone sits above the app lock: on an iPhone simulator the typed line stayed readable, and the
  sheet usable, while the app was locked. No screen of the app may be opened that way.
- The box, its button and the line under it stay just above the keyboard, and only what is above them
  scrolls, so the box is never pushed out of sight at very large text sizes.
- When the server refuses a note with a reason of its own (such as the limit of 1,000 notes), the screen shows
  that reason after "Not saved."
- The keyboard goes away when the app lock comes down over the typing screen, so a PIN is never typed into
  the box, and comes back when the lock lifts.
- Under the app lock the box cannot be typed in at all, and gives the keyboard back if it is handed it. The
  link can reach the app a moment before the app locks, and on an iPhone simulator the box then had the
  keyboard again just after the lock came down, over the lock's own number pad.
- A link that arrives before sign-in, during "Set a PIN", or while only the lock screen is showing is kept
  until the app is on the screen, then opens the typing screen once. Signing out forgets it. (With
  "Write notes without unlocking" on, the lock screen takes the link for its own box instead, and the
  typing screen does not open afterwards: rule 8.)
- Half-typed text survives the app closing, and is offered back next time.
- Free for everyone, not a Plus feature.
- Phone only. The website does not show notes in this version.
- A note still waiting after 45 days is asked about once: cash, keep waiting, or remove.
- Notes are included in the data download and removed with the account.
- Removing a note deletes its words at once. What is left of it (amount, date, bank or cash) stays hidden for
  90 days, so a save that arrives late cannot bring the note back and the four-week count still sees it, and is
  then deleted for good.
- A new date has to be within the last year. A note keeps the date it already has, however old it grows, so an
  old note can still be changed.
- In step 1 the list files notes under the day each is about ("Today", "Yesterday", then the date, with its
  year only when that is not this year), newest day first. A row shows the words (or "No words"), "Bank or
  card" or "Cash", and the amount in plain ink, inside a dashed edge. The total above the list is the server's.
- The "Your notes" card on Home shows only when there is at least one note. It has two buttons side by side:
  the card opens the list, and a round plus, "Write a note", opens the typing screen. It sits outside every
  block that works out or shows a proven total, on both versions of Home.
- "See all" on the typing screen shows only when there is a note to see. It closes the typing screen and opens
  the list, with the More menu under it, so Back from the list goes to the menu.
- A note opens in a sheet, "Change note": amount, words, date, and "Bank or card" or "Cash". The amount box
  reads "1,300", "12.5" and "2k" the way the typing line does. The date offers today back to 366 days, and
  the note's own day when that is older. "Save changes" with nothing changed just closes. The sheet cannot be
  left while a change is on its way to the server.
- "Remove note" asks first: "Remove this note?", "This cannot be undone.", with "Keep" and "Remove". A note
  the server no longer has counts as removed.
- When a change is refused, the sheet shows "Not saved." and the server's own reason. For anything else it
  says "Not saved. Try again." or "Not removed. Try again." and keeps what was typed.
- With no signal the list says "Couldn't load your notes." with "Try again", and never goes back as if quick
  notes were off. Notes already on screen stay when reading them again fails.
- A note always has a day, so the sheet's date offers no "Clear".
- Pulling Home down reads the notes again. Notes are not part of the change stamp, so this is how a note
  written on another phone reaches the card; the list reads them again each time it is opened or pulled down.
- With the phone's text set large, a long amount in the list shrinks to fit its share of the row, and the
  total above the list shrinks to fit the page, so the words always keep their room.

Added while checking on simulators and an emulator (31 December 2026):

- With four small tiles the quick-actions sheet shows two rows of two equal tiles. One row that wraps put
  each tile on a row of its own.
- The typing screen never takes the keyboard under a sheet. A sheet is drawn above every screen, so a link
  that arrives while one is open would otherwise put typed letters into a box nobody can see. The
  quick-actions sheet closes when the typing screen opens over the tabs; under any other sheet the box
  waits, as it does under the lock, until the sheet is gone.
- In "Change note", opening the date on an iPhone puts the keyboard away, so the calendar is not under the
  number pad. This is the shared date field, so it holds on every screen that has one.
- On Android the keyboard does not always come for the asking (from the quick-actions tile, after the back
  button has put it away, after a lock over the open screen). There the screen asks again: when it has
  finished sliding in, and 0.4 and 1 second after asking if the keyboard still has not come. A box that
  holds the focus with no keyboard lets go of it first. Once the keyboard has come, a person who puts it
  away keeps it away.
- The Back Tap page's second step depends on the iPhone's version. On iOS 27 and later: "Open the Shortcuts
  app and tap +. If you see Edit, tap it. Then search for Open URLs and tap it." Earlier versions keep "Open
  the Shortcuts app. Tap +, then Add Action, and choose Open URLs.", which was not looked at on a phone of
  that age. The page also says: "If your iPhone asks whether the shortcut may open Fynora, tap Allow."
- The five steps were followed on a real iPhone on iOS 27 on 1 January 2027 (Sid's, from pictures of each
  screen). What it showed: the search box is there straight after +, with no Edit; the action is named
  "Open URLs"; the link goes into a faint word "URL" in the action's row; the name is changed from the menu
  under the name at the top, where the word is "Rename"; Settings, Accessibility, Touch and Back Tap are
  named as written; after Double Tap there is a row "Shortcuts" that opens a page of shortcuts with a tick
  at its top; the iPhone asked for permission the first time; and tapping the back twice opened Fynora. So
  on iOS 27 and later step 3 reads "Tap the word URL and paste the link. Then tap the name at the top, tap
  Rename, and call it Fynora note." and step 4 reads "Open Settings, then Accessibility, Touch, Back Tap.
  Tap Double Tap, then Shortcuts, then Fynora note, and tap the tick at the top." Earlier versions keep the
  shorter third and fourth steps, not looked at on a phone of that age.
- Not seen on that phone: the words of the permission question and its buttons, whether the shortcut is
  kept without the tick, and the typing screen itself (the phone had a store build from before Quick note,
  so the link only opened the app).
- From a review of the phone change on 1 January 2027, each with a test that failed first:
  - A line that has left the box belongs to the session that typed it. A line still waiting its turn after
    the typing screen has gone is sent only while it is still kept on the phone, which the end of a
    session clears; and a sign-in clears the half-typed line and every kept line again before the session
    starts. Before this, a line queued behind a slow request could be sent under the next account to sign
    in on the phone.
  - A save answered after the screen has gone is not read out.
  - The day above the box is the day the line will be saved under: the day it was typed, for a line "Edit"
    gave back unchanged; otherwise Today. A line whose own day is more than 365 days back is saved under
    today, because the server no longer takes the old day.
  - Words past 140 characters are not cut off at the save. The line stays in the box, Save is off, and the
    screen says "Use 140 characters or fewer."
  - "Not saved" can be wrong in one way: the server kept the note and its answer never arrived. So a line
    "Edit" gave back goes under the key it had even when it is changed, and even after the screen was
    closed and opened again (the key and day are kept with the half-typed line). If the server answers
    with an earlier note under that key, that note is changed to what was typed now, so there is one note
    and not two. If that note has been removed since, what was typed now is saved as a new note.
  - No line is taken until the lines kept from an earlier visit have been read (a moment as the screen
    opens), so no more than three can ever wait and none can be left out of what the phone keeps.

## 7. Not in this version

Home-screen widget. Long-press app icon shortcut. Reading UPI screenshots. Bank email
forwarding. Reminders to write notes. Categories on notes. Any change to how typed payments work
today.

## 8. To check while building

- Whether an iPhone Shortcut that opens the web link starts Fynora directly or opens Safari
  first. If Safari, the Shortcut uses the app's own link form instead. Needs a real iPhone.
- Back Tap steps on a real iPhone, for the help page. Done on 1 January 2027 on iOS 27; see section 6.
- The Expo 58 pages for link handling, before any phone code.
- The next free database change number, at the time the server part starts.
- That the money-screen screenshot rule applies to the notes screens.

## 9. What is already there (read in the code on 31 December 2026)

- The app opens from web links such as `/app/imports`, through one link reader that also
  understands the app's own link form.
- The app lock (PIN or face) sits in front of every screen. (True on that day. Rule 8 has the one
  exception added since.)
- Every payment already has a note field. Nothing fills it when a payment is made.
- Dashboard quick actions hold three rows today: Import statement, Add transaction, Add Goal.
- A typed payment today is saved as a real payment and changes the account balance.
- Production count, same day: no customer has ever typed a payment.
