package com.finora.notification.domain;

/**
 * Semantic trigger names. A caller names the event, never a title/body string -- copy lives in
 * notification_templates so it is reviewable in one place and reusable across channels.
 *
 * <p>Add a value here together with its notification_templates rows; a type with no template row
 * cannot render and will dead-letter.
 */
public enum NotificationType {
    PASSWORD_CHANGED,
    // Sent every time the account is signed in to -- see SignInAlertNotifier. Category SECURITY, so
    // it cannot be switched off. EMAIL (a verified address only) and PUSH, templates in V332 with
    // {{device}}, {{browser}}, {{ip}} and {{time}}: fixed labels and an address, never anything the
    // person signing in typed. Keyed "NEW_SIGN_IN_" + the session id, so one sign-in is told once.
    NEW_SIGN_IN,
    // Sent when sign-in by emailed code is paused for an account after too many wrong codes -- see
    // SignInCodePause. Category SECURITY. EMAIL and PUSH, templates in V333 with {{count}}, {{ip}}
    // and {{time}}. Keyed on the account and the day, so at most one a day.
    SIGN_IN_CODE_PAUSED,
    IMPORT_STATEMENT_READY,
    // Fired once, the first time a statement is held (parser gap or trust review) -- see
    // ImportJobWorker.recordFailure and HeldStatementService.openHold. One shared type for both
    // triggers, deliberately: the frontend's own held-state copy (importJob.ts's detail()) already
    // treats the two reasons identically from the user's point of view -- "the two states differ
    // in why we are looking, never in what the user is waiting for" -- so the notification says
    // the same thing either way, and a reprocess that fails and re-holds the same job does not
    // send a second one (same idempotency key both call sites use, "IMPORT_HELD_" + job id).
    IMPORT_STATEMENT_HELD,
    // Sent when an admin resolves a held import without fixing it -- see
    // AdminHeldImportService.resolve. The body IS the admin's message ({{message}}), so unlike every
    // other type the wording is operator-authored; the email path escapes it as text and the
    // service caps and cleans it before it gets here. Keyed "IMPORT_RESOLVED_" + job id.
    // Also sent, keyed "IMPORT_FAILED_" + job id, when a held import is reprocessed and then ends
    // FAILED (StatementStatusNotifier.notifyFailedAfterHold): the same "held import closed without
    // success" for the user, with the failure code's curated message as {{message}}.
    IMPORT_STATEMENT_RESOLVED,
    // Sent when a reviewer rejects a statement held for trust review -- see
    // HeldStatementService.reject. The trust-review counterpart of IMPORT_STATEMENT_RESOLVED, with
    // fixed copy (V257): the reviewer's reason is internal. Keyed "IMPORT_REJECTED_" + job id.
    IMPORT_STATEMENT_REJECTED,
    // A locked held statement (a password-protected PDF whose password was not kept) once customers
    // are asked for the password -- see LockedHoldPasswordNoticeService and V381. FINANCIAL, PUSH +
    // EMAIL, default sender (a password request never invites a reply). Param: deadline.
    // NEEDED 30 minutes after the ask, keyed "IMPORT_PASSWORD_NEEDED_" + job id + "_" + ask round;
    // REMINDER 2 days after it, "IMPORT_PASSWORD_REMINDER_" + the same; RESUMED in place of NEEDED
    // after saving passwords was off for 24 hours or more, under the NEEDED key of its new round.
    IMPORT_STATEMENT_PASSWORD_NEEDED,
    IMPORT_STATEMENT_PASSWORD_REMINDER,
    IMPORT_STATEMENT_PASSWORD_RESUMED,
    // In place of IMPORT_STATEMENT_REJECTED when the 7-day wait closed a locked hold for want of its
    // password: nobody opened the file, so "we couldn't confirm it was read correctly" is untrue.
    // Keyed "IMPORT_CLOSED_NO_PASSWORD_" + job id (+ "_" + reopens by password, as REJECTED).
    IMPORT_STATEMENT_CLOSED_NO_PASSWORD,
    // Sent when a statement the user can confirm has less than a day before the session sweep
    // removes it -- see UnconfirmedImportReminder. One per user per check, however many of their
    // statements are waiting ({{waiting}} carries the count). Template rows in V269. Keyed
    // "IMPORT_CONFIRM_REMINDER_" + user id + the earliest reminded expiry.
    IMPORT_STATEMENT_CONFIRM_REMINDER,
    // Sent when an Admin or Super Admin opens the real pages of a statement held for review -- see
    // OriginalViewNotices. Tells the customer the date and that it was to fix a reading problem,
    // never who. Fixed copy, templates seeded in V272. Keyed "IMPORT_OPENED_FOR_FIX_" + job id +
    // the India date, so a second opening the same day sends nothing new.
    IMPORT_STATEMENT_OPENED_FOR_FIX,
    // Sent when an admin asks a customer stuck on an upload to send the statement again -- see
    // StuckCustomerResendService. EMAIL only, category FINANCIAL, support@ sender; the email is
    // built from ResendRequestEmail, the template row (V352) is what the outbox stores. Params:
    // firstName (may be absent) and failedOn (ISO date). Keyed "IMPORT_RESEND_REQUEST_" + the
    // request's id, so each request the service allowed sends exactly one email.
    IMPORT_RESEND_REQUESTED,
    // Referral milestone rewards (design spec at docs/superpowers/specs/
    // 2026-09-14-referral-milestone-rewards-design.md). Template rows for all three, per channel,
    // were seeded in V207 alongside this addition -- see this enum's own class comment on why
    // that has to happen together.
    REFERRAL_FRIEND_SUBSCRIBED,
    REFERRAL_MILESTONE_REACHED,
    REFERRAL_GRANT_ACTIVATED,
    // A friend's counted payment was refunded or charged back, so that referral no longer counts
    // (ReferralService.onChargeReversed). Templates seeded in V241 alongside this addition.
    REFERRAL_REVERSED,
    // An admin gave the customer free Plus (PlusGiftService.grant). PUSH only, category FINANCIAL;
    // templates in V360 with {{length}} ("3 months") and {{endsAt}} ("05 Mar 2027"). Sent with the
    // gift itself, in its transaction; the gift email stays a separate admin action. Keyed
    // "PLUS_GIFT_GRANTED_" + the gift's id, so one gift is told once.
    PLUS_GIFT_GRANTED,
    // Sealed passes; templates for both in V387, EMAIL and PUSH, category FINANCIAL. USED goes to the
    // sender when the friend's first statement is saved (SealedPassRewardService), keyed
    // "SEALED_PASS_USED_" + pass id; {{detail}} is one of a few fixed sentences. PLUS_STARTED is only
    // for a grant that had to wait behind other Plus (ReferralGrantSweepService).
    SEALED_PASS_USED,
    SEALED_PASS_PLUS_STARTED,
    /** Statement refresh, step 5: an improved parser would change some of the user's statements. */
    STATEMENT_REFRESH_AVAILABLE,
    // An admin applied a statement correction on the user's behalf -- see
    // AdminStatementCorrectionService. {{message}} is built from the correction's own counts and
    // names the account; never an amount or a narration. Templates in V284. Keyed
    // "STATEMENT_CORRECTED_" + the refresh run id, so one correction is told once.
    STATEMENT_CORRECTED_BY_SUPPORT,
    // Sent to the customer the moment they raise a support ticket -- see SupportTicketService.create.
    // EMAIL only, fixed copy seeded in V287 with {{ticketNumber}} as its one param (never the
    // ticket's subject or description, which are the customer's own words). Keyed
    // "SUPPORT_TICKET_RECEIVED_" + ticket id, so a retried create can never send a second one.
    SUPPORT_TICKET_RECEIVED,
    // An admin push campaign (com.finora.notification.campaign). Like IMPORT_STATEMENT_RESOLVED the
    // wording is operator-authored: the PUSH template (V261) is {{title}} / {{message}}. PUSH only,
    // no EMAIL row, so a request for any other channel would dead-letter -- the campaign sender
    // only ever asks for PUSH.
    CUSTOM_PUSH,
    // An admin closed the customer's ticket as a duplicate of one they raised earlier -- see
    // SupportTicketDuplicateService. EMAIL only, fixed copy seeded in V288 with two params, both
    // ticket numbers ({{ticketNumber}}, {{referenceNumber}}); never the ticket's subject or
    // description. Keyed "SUPPORT_TICKET_DUPLICATE_" + ticket id, so a ticket is only ever told once.
    SUPPORT_TICKET_DUPLICATE,
    // An admin resolved, or closed, the customer's ticket and chose to tell them -- see
    // SupportTicketService.updateStatus. EMAIL only, verified addresses only. Stored copy seeded in
    // V311 with {{ticketNumber}}; the sent email is built by ResendEmailProvider and may carry the
    // admin's message from params. Keyed type + "_" + ticket id: a ticket finishes once, so once.
    SUPPORT_TICKET_RESOLVED,
    SUPPORT_TICKET_CLOSED,
    // Gate 2b spec §6: the month-start statement nudge (StatementMonthStartNudge), category
    // REMINDERS, PUSH only. Two types because a template is one row per (type, channel) and the two
    // cases have different copy (V289). FIRST: no statement imported yet, {{month}} is last month's
    // name. NEXT: an account's latest statement ended more than 33 days ago; no params. Both share
    // one key per user per month, "STATEMENT_MONTH_START_" + user id + "_" + YearMonth, so a user
    // gets at most one of either in a month. Never a bank, account or amount: it shows on lock screens.
    STATEMENT_MONTH_START_FIRST,
    STATEMENT_MONTH_START_NEXT,
    // The day-after-sign-up email to a customer who has not saved a statement (FirstStatementEmailJob),
    // category FINANCIAL, EMAIL only, support@ sender. The email is built by
    // ResendEmailProvider.sendFirstStatementEmail; the template row (V382) is what the outbox stores.
    // No params: the first name is read at send time. Keyed "FIRST_STATEMENT_REMINDER_" + user id, so
    // a customer gets it once, ever.
    FIRST_STATEMENT_REMINDER,
    /** People Part 17: about 3 hours after an upload whose Part 15 card is still showing. */
    PEOPLE_UPLOAD_NEWS,
    /** People Part 17 PR 2: a due date set on money owed to the user has passed. */
    PEOPLE_DUE_PASSED,
    /** People Part 17 PR 2: a due date the user set to pay someone back has passed. */
    PEOPLE_REPAY_DUE_PASSED,
    /** People Part 17 PR 2: someone has owed the user for 60 days, with no due date. */
    PEOPLE_OWED_A_WHILE,
    /** People Part 17 PR 2: an office reimbursement still waiting 30 days after its bill. */
    PEOPLE_REIMBURSEMENT_WAITING,
    /** People Part 17 PR 3: the monthly "With people" email (EMAIL only, opt-in). Params: {@code month}
     *  (yyyy-MM) only; names and amounts are built at send time, never stored. */
    PEOPLE_MONTHLY
}
