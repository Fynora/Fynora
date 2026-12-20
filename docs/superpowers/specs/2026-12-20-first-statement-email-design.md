# First-statement email

Approved by Sid on 2026-12-20 ("Build the email").

## Why

On 20 December 2026, 11 verified customers had joined since 25 October and one had saved a statement.
The only reminder to add a first statement was the month-start push, and none of the other ten had a
phone that could receive one. Email is the only channel that reaches them.

## What it does

One email, once per customer, the day after sign-up, to someone who has saved no statement. It says how
to get the PDF from the bank, that a locked PDF is fine, and links to Import. Success is people who save
a statement after it; the numbers are small, so read them case by case.

## Who gets it

Active customer accounts, not internal ones, with a verified phone number and a verified email address, that:

- signed up at least 24 hours and less than 4 days ago (`app.reminders.first-statement.max-age-days`);
- have never saved a statement, deleted ones included;
- have no statement on its way: being read, held for our check, or waiting for them to confirm;
- have not used Import today: they may be in the middle of it;
- have had no other email about a statement in the last 24 hours;
- have not been emailed by our team to send a statement again;
- have the Email switch on in their notification settings.

It is sent between 10:00 and 20:00 India time. The outbox key has the customer and no date, so a rerun or a
second instance never sends a second one.

## Approaches considered

1. **A scheduled job on the notification outbox (chosen).** Retries, the opt-out and once-only delivery
   already exist there, and the month-start push works the same way.
2. Add an email to the month-start push. Least code, but someone who signs up on the 10th would wait
   three weeks, by which time they have gone.
3. Send it by hand from admin. No code, but it depends on someone remembering every day.

## Decisions

- **Verified email addresses only.** An address nobody confirmed may belong to someone else.
- **The existing Email switch,** not a new one. Its description in both apps now mentions this email.
- **No password rules.** The email says a locked PDF opens with the password the customer already uses for
  it, never how a bank builds one (owner decision, 2026-10-31).
- **The button goes to `/app/imports/new`.** The phone app opens links under `/app/imports`, not
  `/app/import`, which would leave an app customer signed out in a browser. The web sends it on to Import.
  Phone builds up to 1.2.5 open Statement History, which points to the Import tab; later ones open Import.
- **The first name is read when the email is sent,** not stored in the outbox.
- **Older sign-ups are not emailed** unless the number of days is raised. That is Sid's decision.

## Not included

A second email, a push, or a figure on the admin Activation page.
