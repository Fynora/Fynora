# People list — design

Status: approved by Sid on 2026-12-06 (approach A and the mockup, "Looks right, go A").

## Why

There is no list of people on web or phone. A person can be reached in two ways only: Insights'
"With people", which appears only while money is open with someone, and a payment's "See X" link,
which appears only on a payment with a clear id. To tag a cook or check a friend's history, the
customer has to search Transactions. This came out of the relationships tap-through (idea 1 of the
seven tag ideas, 2026-12-06).

## Goals, non-goals, anti-goals

Goals
- A People entry in More → Money on the phone, and one more sidebar link on the web.
- A list of everyone the apps already treat as a person, searchable by name. Each row shows the
  person's tag, their open balance if there is one, and when they last had a payment.
- Tapping a row opens the existing person page.

Non-goals
- Shops and payees without one clear id. They are not people, so they never appear.
- Editing from the list: tagging and renaming stay on the person page.
- Filters or sorting by tag, and regrouping the menus. The web sidebar's grouping (nav plan Task 1)
  stays gated by its analytics baseline. This change only adds one link to today's flat list.

Anti-goals
- A person shown twice because two of their ids were joined.
- An employer from an office reimbursement (Part 12) shown as a person.
- An old store build that breaks. The change only adds an endpoint and fields, so old apps never
  call it.

## Approaches

- **A. New `GET /people/all` (chosen).** It reuses the collection that already drives the
  "Whose payment is this?" and Split pickers (`PeopleService.candidates`), with no 50-row cap. It adds
  the tag, the family flag and the open balance. The apps load it once and search on the device.
- B. Reuse `/split-candidates`. Rejected: it caps at 50 rows, so someone could be missing, and it has
  no tag or balance, so each row would need its own request.
- C. Add `?all=true` to `GET /people`. Rejected: that endpoint means "everyone with open money", and
  Insights and old store builds depend on that meaning.

## The design

Server
- `GET /api/v1/people/all` returns `List<PeopleListItem(personKey, label, latest, typed, relationship,
  family, owedToUser)>`.
- Who is in it: the same set `candidates()` builds, with no name filter and no cap. That set is people
  with a person setting, people with an open balance, payees marked as a person, and people chosen for
  an unclear payment. Joined ids fold into their main id. Employers-only people and keys that are not
  one person are dropped. A person with no label is skipped, as the pickers already do.
- `owedToUser` is the ledger balance (0 when nothing is open). `relationship` and `family` come from
  the same helpers that `GET /people` uses.
- Order: newest `latest` first, people with no payment last, then by label, then by key.
- `candidates()` and the new method share one collection helper, so the pickers and the list can never
  disagree about who is a person.

Apps (web and phone)
- **Each row** shows the label, the tag as a small neutral chip, and one sub-line:
  - "Owes you ₹700" in success ink, or "You owe ₹1,200" in danger ink, while money is open;
  - otherwise "Latest payment 3 Dec" (the wording the Part 5 picker already uses);
  - "Typed in by you" for someone typed in with no payment.
- The tag chip uses the same labels as the person page. A legacy family flag with no tag reads
  "Family".
- **Search** is a name filter on the device, ignoring case. When nothing matches it says
  "No one called 'xyz'."
- **Empty list:** "People you pay or get money from show up here after you import a statement."
- **Load failure:** "Couldn't load your people." with a Try again button.
- **Phone:** a "People" row in More's Money group, and a `People` screen in the More stack. A tap
  opens the existing `Person` screen.
- **Web:** a "People" sidebar link right after Transactions, and an `/app/people` page. A tap opens the
  existing `/app/people/:personKey`.

Navigation analytics
- A new taxonomy entry `{ id: 'people', group: 'money', label: 'People' }` goes in both taxonomy
  files, which CI checks are identical.
- Each new navigation reports through `trackNavigation`, and the coverage script's route map learns
  `/app/people`.
- The nav taxonomy spec gets an amendment line saying so.

## Privacy

Nothing new leaves the account. The list reads only the customer's own data.

## Left to the builder

The icon, exact spacing, and test names. Tests at every level must cover:
- a joined person shown once;
- an employer left out;
- a typed-in person included;
- the no-cap case (more than 50 people);
- the balance signs and the empty state.
