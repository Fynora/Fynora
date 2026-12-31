# Quick note: design

Date: 31 December 2026. Status: approved by Sid on 31 December 2026, with mock-up version 2.
The server part of step 1 is built and merged (same day). Of the phone part, the first piece is built (reading the typed line, the half-typed text, the server calls); no screen yet. Build plan for step 1: `docs/superpowers/plans/2026-12-31-quick-note.md`; the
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

Typing screen (opens straight from the link, after the app lock):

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
- "Bank or card" is chosen by default. One tap changes it to Cash.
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

## 7. Not in this version

Home-screen widget. Long-press app icon shortcut. Reading UPI screenshots. Bank email
forwarding. Reminders to write notes. Categories on notes. Any change to how typed payments work
today.

## 8. To check while building

- Whether an iPhone Shortcut that opens the web link starts Fynora directly or opens Safari
  first. If Safari, the Shortcut uses the app's own link form instead. Needs a real iPhone.
- Back Tap steps on a real iPhone, for the help page.
- The Expo 58 pages for link handling, before any phone code.
- The next free database change number, at the time the server part starts.
- That the money-screen screenshot rule applies to the notes screens.

## 9. What is already there (read in the code on 31 December 2026)

- The app opens from web links such as `/app/imports`, through one link reader that also
  understands the app's own link form.
- The app lock (PIN or face) sits in front of every screen.
- Every payment already has a note field. Nothing fills it when a payment is made.
- Dashboard quick actions hold three rows today: Import statement, Add transaction, Add Goal.
- A typed payment today is saved as a real payment and changes the account balance.
- Production count, same day: no customer has ever typed a payment.
