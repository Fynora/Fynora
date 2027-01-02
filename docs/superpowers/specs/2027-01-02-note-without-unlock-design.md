# Writing a quick note without unlocking: short design

Status: approved by the owner and built on 2 January 2027 (section 10 says how). Tested in the
phone's test suite and looked at on an iPhone simulator. Not yet tried on a real iPhone.
Adds to: `docs/superpowers/specs/2026-12-31-quick-note-design.md` (changes its rule 8).

## 1. Why

Quick note exists to be fast: tap the back of the iPhone twice, type `250 chai`, done. Today the
app lock comes first, so every such open starts with Face ID, and with the PIN pad whenever Face ID
misses. The owner tried it on a real iPhone and the lock is the slow part.

## 2. What is true today (read in the code on 2 January 2027)

- The app lock sits in front of every screen. Opening the app always asks for the PIN or Face ID,
  except when the app was left less than 60 seconds ago.
- The phone's saved session is already there while the lock is showing. The lock hides the screens;
  it does not hold back the session. So a note can be sent to the server while the app is locked.
- The app cannot tell a Back Tap from anything else that opens the link. Another app, a web page or
  a QR code opens the same link and gets the same result.
- The typing screen shows things saved earlier: buttons with words from earlier notes, "See all",
  lines still waiting to be sent, and a half-typed line. Closing it lands inside the app.
- A link that arrives while the lock is showing is already kept above the lock until the app opens.
- The Back Tap set-up page says "Fynora still asks for your PIN or Face ID first."

## 3. What we want, and what we must never do

Want:

- With the person's own choice, the link opens a box for writing one note, with no Face ID and no
  PIN.
- Everything else in Fynora stays behind the lock exactly as today.

Not part of this:

- Voice. Reading or changing earlier notes without unlocking. Anything new for Android home screens.

Must never happen:

- Anything saved earlier becomes readable in front of the lock: note words, amounts, how many notes
  there are, the person's name or email, any money figure.
- Any way from the box into the app without the PIN or Face ID.
- The change reaching a person who did not choose it.

## 4. Ways considered

- **A. Open today's typing screen without the lock.** Rejected: it shows words from earlier notes,
  and closing it opens the whole app.
- **B. A write-only box, behind a switch that is off until the person turns it on (picked).** The
  box shows nothing from before and leads nowhere. Every customer was told the lock covers the whole
  app, so each person chooses this for themselves.
- **C. The same box, on for everyone.** Rejected: it changes the lock for people who never asked.
- **D. A longer wait before the app locks again (say five minutes instead of one).** Rejected: it
  loosens the lock for every screen and does nothing when the app was closed.
- **E. Leave it.** Face ID usually takes about a second, but a miss means typing the PIN, and the
  four-week count would then measure a slower product.

## 5. The design

**The switch.** "Write notes without unlocking", off by default. It is shown in two places:
Settings, Security, and the Back Tap set-up page. Words under it:

> The Quick note link opens a box for writing a note. Nothing saved in Fynora can be seen there.
> Anyone holding your unlocked phone could add a note.

The choice is kept on this phone only, is forgotten at sign-out and at sign-in, and counts as off
whenever it cannot be read.

**When the box shows.** Only when all of these are true: the switch is on, the phone is signed in,
a PIN is set, the lock screen is showing, and the Quick note link has just arrived. Then the box is
drawn in place of the PIN pad, and Face ID is not asked for. In every other case the link behaves
as it does today. If the app is already open, the ordinary typing screen opens, as today.

**What the box has.**

```
  Quick note                              Done
  ( lock  Fynora is locked )

              Rs 250
               chai
               Today

  ( Bank or card )   ( Cash )
  +----------------------------------+
  | 250 chai                         |  ( Save note )
  +----------------------------------+
  A note, not a payment. Your totals do not change.
  You can only write a note here. Done shows the lock.
```

The words are the ones in the mock-up the owner saw before approving: a "Fynora is locked" badge
under the title, and the last line.

Mock-up (clickable): https://claude.ai/artifact/6V2RoahbcXkEWJCZWjV4mv

- After a save: "Saved Rs 250 chai" and "Undo", for notes saved in this visit only.
- "Done" closes the box and shows the ordinary lock screen. Unlocking then opens the app where it
  was; the typing screen does not open a second time for the same link.
- The box always starts empty, on "Bank or card".

**What the box never has.** Buttons with earlier words, "See all", "Open Quick note faster", lines
waiting from before, a half-typed line from before, and anything read from the server. The only
thing it receives from the server is the answer to its own save.

**Leaving mid-line.** The box keeps its unsaved line while the app stays in front, and for trips
away shorter than 60 seconds (the lock's own rule). After a longer trip, or "Done", the unsaved
line is dropped and the ordinary lock screen shows. The half-typed line kept by the ordinary typing
screen is neither read nor overwritten by the box.

**No signal.** A saved line that cannot be sent is kept on the phone, as today, and the box says
"Not saved. Your note is still here. Try again." for that line. Lines already waiting from before
are sent quietly when the box opens; nothing about them is shown or read out. If three lines are
already waiting and the new one cannot be kept, the box says "Not saved. Unlock Fynora and try
again."

**Server says no.** If Quick note is switched off on the server, the box closes to the lock screen,
as the typing screen closes today.

**Unchanged.** Wrong-PIN counting, "Forgot PIN?", the 60-second rule, the block on screenshots, the
rule that note words never go into a log or an error report, and everything about the link itself:
it still carries no information.

**Words that change elsewhere.**

- Rule 8 of the Quick note design now names the exception, and so do that design's lines about a
  link that arrives at the lock screen, and the "when it asks" rule of the lock's own design
  (`2026-11-10-mobile-pin-unlock-and-web-idle-signout-design.md`). Done in the same change.
- The Back Tap set-up page says "Fynora still asks for your PIN or Face ID first." only while the
  switch is off. Done.
- Public pages were searched on 2 January 2027 for anything that says the lock covers every
  screen. One sentence was found, on the website's privacy page: opening the app needs a 4-digit
  PIN (or Face ID or a fingerprint). It is still true as written, because the app stays locked
  while the box is up, but it does not mention the box. It is **not changed here**: it is public
  legal wording, and the page does not yet say anything about notes either. The owner decides
  whether to add a sentence.

## 6. Risk we accept

A person holding the unlocked phone can add notes the owner did not write. They can read nothing,
notes never change a total, and the owner can remove them. The switch's own words say this.

## 7. How we will know it works

Tests written first, each seen failing:

- Switch off: the link behind the lock shows the PIN pad and asks for Face ID, as today.
- Switch on: the link behind the lock shows the box, Face ID is not asked for, and nothing from
  earlier notes is on the screen or offered to a screen reader.
- The box shows for a lock at app start and for a lock over an app left in the background.
- No box while signed out, during "Set a PIN", after the session has ended, or without the link.
- "Done", a trip away of more than 60 seconds, and a server "no" each end on the ordinary lock
  screen with the app still hidden.
- A save reaches the server once; a failed save is kept and sent later; "Undo" removes only a note
  from this visit.
- Sign-out and sign-in both turn the switch off.

Then on a real iPhone, with the owner: Back Tap from the home screen with the app closed, and again
with the app left in the background for over a minute.

## 8. Not established

- In what order a real iPhone delivers the link and brings up Face ID when the app comes back from
  the background. On a simulator the link reached the app before the lock. The build does not
  depend on a guess about this: it answers both orders (section 10), and the worst case is
  today's behaviour, Face ID first and then the typing screen. Which order a real iPhone uses, and
  so how often the box is what the person gets there, is still to be seen on one.
- Whether an iPhone runs the Back Tap shortcut while the phone itself is locked. That lock is the
  phone's, not Fynora's, and this design does not change it.
- How many people will turn the switch on. Nothing in this design counts it.

## 9. Left to the builder

Where the box's code lives, how the lock learns that the link has arrived in both lock cases, and
how the switch is stored, provided sections 3, 5 and 7 hold.

## 10. As built (2 January 2027)

- **One box, two places.** Everything the typing screen did moved into one component
  (`mobile/src/components/notes/QuickNoteBox.tsx`). The typing screen is that box with its place
  among the app's screens; the lock draws the same box with `locked`. So a note is read, sent, kept
  and undone by the same code either way, and the locked form only takes things away: no plan or
  notes asked for, no earlier words, no earlier half-typed line, no links, "Done" always.
- **The switch** is one key in the phone's protected storage, next to the Face ID choice
  (`mobile/src/lib/noteWithoutUnlock.ts`). A write counts only once it has been read back. In
  Settings it is shown only to a person who has quick notes. Sign-out turns it off; sign-in turns
  it off again and waits for that before the session starts.
- **How the lock learns of the link.** Three ways, because the link can arrive at three moments:
  1. The app was opened by the link. The lock is not up yet when the link is read, so the link
     waits where links are kept, and the lock asks for it as it comes up. The switch and the Face
     ID choice are read together and acted on together, so Face ID is never asked for in between.
  2. The link arrives while the lock screen is up. The lock takes it and draws the box.
  3. The link arrives as the app comes back after more than 60 seconds away, before the app has
     been told it is in front again. The lock comes down there and then, with the box.
  A link the lock takes is used up: the typing screen does not open after the unlock. A link the
  lock does not take behaves exactly as before.
- **When the lock leaves the link alone although the switch is on.** While Face ID is already being
  asked for, or a PIN is being checked: either may open the app a moment later, and the link then
  opens the typing screen inside it, as before. Also while signed out, during "Set a PIN", and while
  the app is open and in front.
- **Face ID after the box.** While the box is up Face ID is not asked for. "Done", a trip away of
  more than 60 seconds, and a server "no" all lead to the ordinary lock screen, which asks for Face
  ID the way it always does.
- **The link again.** While the box is up it keeps the box and the line in it. After more than 60
  seconds away it starts a new, empty box.
- **Three lines already waiting.** The new line stays in the box and the box says "Not saved.
  Unlock Fynora and try again." It is not kept on the phone, so "Done" drops it.
- **Whether quick notes are on.** The box does not ask the server. It goes by what the app already
  holds, and a save the server refuses closes it.

**Found in a review after the build, and fixed in the same change (2 January 2027).**

- **A note that could not be sent from in front of the lock could be lost.** The typing screen is
  often still open inside the app when the lock comes down over it, and the box is then drawn in
  front of the lock while that screen is still there underneath. Both keep their waiting lines in
  the same places on the phone, and each wrote "these lines and no others". So a line the box
  kept because it could not be sent was wiped the next time the typing screen saved a line of its
  own. Now a line is kept and forgotten one at a time, and nobody forgets a line it does not know
  (`keepUnsent` in `mobile/src/lib/quickNoteDraft.ts`). Changes to the kept lines run one after
  another; reading them, and clearing them at the end of a session, never wait for that.
- **The same line was not shown after unlocking.** The typing screen read the kept lines once, as
  it opened, so a line the box had kept stayed out of sight until the screen was closed and opened
  again. A person who typed it a second time meanwhile would have ended with two notes. Now the
  typing screen reads the kept lines again when the lock lifts off it, shows such a line and sends
  it again, exactly as it does for a line kept from an earlier visit.
- **A line being kept while a session ended** could land after the clearing and be there for the
  next person to sign in. It is now not kept.
- **The switch could stay on for the next person** if the phone refused to delete the stored
  choice at sign-out and at sign-in. "Off" is now written over it when deleting does not work.

**Seen on an iPhone simulator (development build, local test server, 2 January 2027).** With the
switch on: the link that opened the app gave the box in place of the number pad, with no button for
a word from a note saved earlier; a note saved from it reached the server; "Done" gave the number
pad, and unlocking opened Home, not the typing screen. After 68 seconds in the background the link
gave a new, empty box. With the switch off, the same link gave the number pad, and unlocking opened
the typing screen as before. The switch showed in both places and agreed between them. Not looked
at: Android, large text, dark mode, Face ID (the simulator had none set up).
