import * as Sentry from '@sentry/react';
import type { Breadcrumb, ErrorEvent } from '@sentry/react';

/**
 * Crash reporting.
 *
 * Ported from mobile/src/lib/monitoring.ts, which established the rules this app has to follow
 * too. The scrubbing decisions there are not repeated in full here -- read that file for the
 * reasoning. What IS spelled out below is where the web version has to go *further*, because the
 * browser leaks things a native app has no equivalent of.
 *
 * Disabled unless VITE_SENTRY_DSN is set, mirroring how every other external integration in this
 * codebase behaves (RESEND_API_KEY, GOOGLE_APPLICATION_CREDENTIALS, EXPO_PUBLIC_SENTRY_DSN):
 * absent config degrades to a no-op rather than crashing or half-working. That also keeps local
 * development and the test suite free of network calls with no extra setup.
 *
 * ---
 *
 * Why this exists at all: until now the two web apps had no crash reporting of any kind, while the
 * mobile app -- the newest and least-used surface -- had it. A render error in this app unmounts
 * the tree and leaves a blank white page, and nothing anywhere would tell you it happened. That is
 * not hypothetical: a routing defect with exactly that symptom shipped and was found by navigating
 * to a bad URL on purpose, because no mechanism existed that could have reported it.
 *
 * ---
 *
 * THE WEB-SPECIFIC PART.
 *
 * On mobile there is no URL. Here there is, and this app puts sensitive things in it:
 *
 *   - Ledger.tsx keeps the transaction search term in `?q=` (see its useSearchParams call), so the
 *     single most sensitive free-text field in the product -- a merchant, a landlord, a clinic, the
 *     user's own name -- is sitting in the address bar.
 *   - ResetPassword.tsx reads a live password-reset token from `?token=`.
 *
 * Both end up in two places Sentry collects by default: `event.request.url` (handled by scrubEvent,
 * inherited from mobile) and **navigation breadcrumbs**, whose `from`/`to` are full URLs. Mobile's
 * scrubBreadcrumb passes navigation breadcrumbs through untouched because on a native app they are
 * just screen names. Copying it verbatim would have shipped the search term and the reset token to
 * a third party on every crash. Hence the navigation branch below, which has no mobile counterpart.
 *
 * `ui.click` breadcrumbs are deliberately KEPT. Sentry records a DOM path for those, which can
 * include `aria-label`/`title`; every such attribute in this app was checked and they are all
 * static UI strings ("Close", "Next page", "Hide password"), never user or financial data. They are
 * genuinely useful for reproducing a crash, so they are not dropped on a risk that was looked for
 * and not found.
 */

/*
 * Patterns for redactMessage. Same as the backend's SentryScrubber, plus UPI handles and amounts
 * written with separators, which a client can see in its own data.
 */
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
/** Runs after EMAIL, so whatever still has an `@` between two words is a handle like name@bank. */
const UPI_HANDLE = /[A-Za-z0-9._-]{2,}@[A-Za-z][A-Za-z0-9]+/g;
const PHONE = /(\+?91[-. ]?)?[6-9]\d{9}/g;
const SINGLE_QUOTED = /'[^']{0,200}'/g;
const DOUBLE_QUOTED = /"[^"]{0,200}"/g;
const BACKTICK_QUOTED = /`[^`]{0,200}`/g;
/** 1,23,456.78 and 123,456.78: an amount once it has separators. */
const GROUPED_AMOUNT = /\d{1,3}(?:,\d{2,3})+(?:\.\d+)?/g;
/** Four or more digits: account numbers, card fragments, references. "row 42" and "HTTP 500" stay. */
const LONG_DIGITS = /\d{4,}/g;
/** Longer messages are cut before redaction; the start is what identifies an error. */
const MAX_MESSAGE_LENGTH = 2000;

/**
 * Redacts what an error message can quote: the input that failed.
 *
 * The app writes its own messages without customer data, but a library, the runtime or the server
 * can put the failing value in one -- "Unexpected token ... is not valid JSON" quotes the response
 * it could not parse. Over-redaction is the accepted cost: "Cannot read property 'balance' of
 * undefined" loses the property name, because the rule that removes it is the same one that
 * removes a quoted narration. Mirrors SentryScrubber.redactMessage on the backend.
 *
 * This is defence in depth, not a privacy boundary. Patterns cannot recognise an unquoted name or
 * narration: "Failed to categorise payment to Example Merchant" passes through unchanged, and so do
 * amounts under 1,000 written without separators. So write error messages as fixed text, and put
 * context in `details` (fixed labels and numbers) rather than in the message.
 */
export function redactMessage(message: string): string {
  // Capped first: the patterns rescan from every position, which is slow on a message the size of
  // a response body, and this runs on the error path where it must stay cheap.
  const capped =
    message.length > MAX_MESSAGE_LENGTH ? `${message.slice(0, MAX_MESSAGE_LENGTH)}…` : message;
  return capped
    .replace(EMAIL, '{email}')
    .replace(UPI_HANDLE, '{upi}')
    .replace(UUID, '{id}')
    .replace(PHONE, '{phone}')
    .replace(SINGLE_QUOTED, "'{redacted}'")
    .replace(DOUBLE_QUOTED, '"{redacted}"')
    .replace(BACKTICK_QUOTED, '`{redacted}`')
    .replace(GROUPED_AMOUNT, '{n}')
    .replace(LONG_DIGITS, '{n}');
}

/** Page URLs can carry a search term or a reset token after `?` or `#`; a script path does not need them. */
function withoutQuery(value: unknown): unknown {
  return typeof value === 'string' ? value.split(/[?#]/)[0] : value;
}

/**
 * Keeps what identifies a stack frame (file, function, line, column) and drops what can carry data:
 * local variables and the lines of source around the frame. Sentry resolves source context on its
 * side from the uploaded source maps, so dropping the copy sent from the device loses nothing.
 */
function scrubFrames(stacktrace: { frames?: unknown[] } | undefined): void {
  if (!stacktrace || !Array.isArray(stacktrace.frames)) return;
  for (const raw of stacktrace.frames) {
    if (!raw || typeof raw !== 'object') continue;
    const frame = raw as Record<string, unknown>;
    delete frame.vars;
    delete frame.pre_context;
    delete frame.context_line;
    delete frame.post_context;
    frame.filename = withoutQuery(frame.filename);
    frame.abs_path = withoutQuery(frame.abs_path);
  }
}

/**
 * Sentry's click breadcrumbs describe the element as a selector, and always include its aria-label,
 * title and alt, whatever `serializeAttribute` says (@sentry/browser-utils htmlTreeAsString). This
 * app builds many labels from data ("Edit the <category> limit, now <amount>"), so the values are
 * dropped and the attribute names kept. The second pattern catches a value cut off by Sentry's
 * selector length limit, which has no closing quote. Accessibility labels themselves are untouched.
 */
export function withoutLabelValues(selector: string): string {
  return selector
    .replace(/\[(aria-label|title|alt)="[^"]*"\]/g, '[$1]')
    .replace(/\[(aria-label|title|alt)="[^"]*$/, '[$1]');
}

/** Replaces UUIDs and long digit runs in a path, so error grouping still works but the specific
 *  account, transaction, or statement isn't identifiable. */
export function redactPath(path: string): string {
  return path
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '{id}')
    .replace(/\b\d{4,}\b/g, '{n}')
    // A sealed pass code: whoever holds it can use the pass. Same rule as the backend's SealedPassCodes.
    .replace(/\/passes\/[A-Za-z0-9]{10}(?![A-Za-z0-9])/g, '/passes/{code}');
}

/** Drops the query string entirely -- it carries the ledger's free-text search term and the
 *  password-reset token -- and redacts identifiers from what's left. */
export function scrubUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const [withoutQuery] = raw.split('?');
  return redactPath(withoutQuery);
}

/**
 * Returning null drops the breadcrumb entirely.
 *
 * Console output is the least controlled surface in the app: any `console.log` left in while
 * debugging becomes a breadcrumb, and what people log while debugging a finance bug is amounts and
 * account numbers. Dropped wholesale rather than filtered, because a filter has to be right every
 * time and dropping only has to be right once.
 */
export function scrubBreadcrumb(breadcrumb: Breadcrumb): Breadcrumb | null {
  if (breadcrumb.category === 'console') return null;

  // A breadcrumb's message can quote an earlier error (Sentry records one for each event it sends).
  const message =
    typeof breadcrumb.message === 'string' && breadcrumb.category?.startsWith('ui.')
      ? withoutLabelValues(breadcrumb.message)
      : breadcrumb.message;
  const crumb =
    typeof message === 'string' ? { ...breadcrumb, message: redactMessage(message) } : breadcrumb;

  if (crumb.category === 'xhr' || crumb.category === 'fetch') {
    const data = crumb.data ?? {};
    // Method and status are what make a network breadcrumb useful; the body and headers are what
    // make it dangerous. Rebuilt from scratch rather than deleted key by key, so a field Sentry
    // adds in a future version isn't included by default.
    return {
      ...crumb,
      data: {
        method: data.method,
        status_code: data.status_code,
        url: scrubUrl(data.url),
      },
    };
  }

  // Web-only, no mobile counterpart -- see this module's doc comment. `from`/`to` are full URLs,
  // and this app's URLs carry the ledger search term and the password-reset token. Rebuilt rather
  // than patched so no other field Sentry attaches here survives by default.
  if (crumb.category === 'navigation') {
    const data = crumb.data ?? {};
    return {
      ...crumb,
      data: {
        from: scrubUrl(data.from),
        to: scrubUrl(data.to),
      },
    };
  }

  return crumb;
}

/** Strips request bodies and identity from an outgoing event, and redacts its messages. */
export function scrubEvent(event: ErrorEvent): ErrorEvent {
  if (event.request) {
    // A registration failure would otherwise ship email, phone, and password in request.data. On
    // web, request.url is the PAGE url, so this is also what keeps `?q=` and `?token=` out.
    event.request = {
      method: event.request.method,
      url: scrubUrl(event.request.url),
    };
  }

  delete event.user;

  if (event.breadcrumbs) {
    event.breadcrumbs = event.breadcrumbs
      .map(scrubBreadcrumb)
      .filter((b): b is Breadcrumb => b !== null);
  }


  // The exception's message is the one field the app does not fully control. Its type is kept, and
  // its stack frames keep file, function and line (scrubFrames).
  for (const exception of event.exception?.values ?? []) {
    if (typeof exception.value === 'string') exception.value = redactMessage(exception.value);
    scrubFrames(exception.stacktrace);
  }
  for (const thread of event.threads?.values ?? []) scrubFrames(thread.stacktrace);

  // Nothing in this app sets extras, so clearing them is lossless and keeps the channel closed.
  delete event.extra;
  if (typeof event.message === 'string') event.message = redactMessage(event.message);
  if (event.logentry) {
    if (typeof event.logentry.message === 'string') {
      event.logentry.message = redactMessage(event.logentry.message);
    }
    if (Array.isArray(event.logentry.params)) {
      event.logentry.params = event.logentry.params.map((p: unknown) =>
        typeof p === 'string' ? redactMessage(p) : p
      );
    }
  }

  return event;
}

/**
 * Everything Sentry's SDK can collect on its own, switched off. Replaces `sendDefaultPii: false`,
 * which Sentry 11 removed: its replacement, `dataCollection`, collects everything it can unless
 * told otherwise, so deleting the old flag without this would have turned collection ON.
 *
 * Written as the full list of categories Sentry 10 and 11 have in common, not just the ones that
 * matter in a browser today, so one that gains an effect later is off here rather than on by
 * default. The exception is `queues`: Sentry 10 has no such field (setting it would not compile
 * there), and in 11.8.0 nothing but the option resolver reads it.
 *
 * Two traps this shape avoids, both checked against the published SDK source:
 *   - `httpHeaders` is the `{ request, response }` object, never a bare `false`. Sentry 10 reads
 *     `httpHeaders.request`, finds nothing on a boolean, and falls back to collecting headers.
 *   - Once `dataCollection` is set, Sentry 10 ignores `sendDefaultPii` altogether, so the old flag
 *     is not kept alongside this as a second line of defence -- it would do nothing, and Sentry 11
 *     no longer accepts it as an option.
 *
 * `scrubEvent` and `scrubBreadcrumb` still run on whatever is left; this narrows what reaches them.
 */
export const NO_DATA_COLLECTION: NonNullable<Sentry.BrowserOptions['dataCollection']> = {
  userInfo: false,
  cookies: false,
  httpHeaders: { request: false, response: false },
  httpBodies: [],
  urlQueryParams: false,
  graphQL: { document: false, variables: false },
  genAI: { inputs: false, outputs: false },
  databaseQueryData: false,
  stackFrameVariables: false,
};

export function initMonitoring(): void {
  const dsn = import.meta.env.VITE_SENTRY_DSN;
  if (!dsn) return;

  Sentry.init({
    dsn,

    // Never attach IP address, cookies, or user identity -- see NO_DATA_COLLECTION. Stated rather
    // than inherited, because this is the setting whose accidental flip would be most damaging.
    dataCollection: NO_DATA_COLLECTION,

    environment: import.meta.env.DEV ? 'development' : 'production',

    // Matches the release name source maps were uploaded under (vite.config.ts), so Sentry can
    // resolve a minified frame back to a real file and line. `|| undefined` rather than passing
    // '' through: an empty string (no CF_PAGES_COMMIT_SHA -- local dev, or a deploy pipeline
    // other than Cloudflare Pages) is a real release name to Sentry, not "no release set".
    release: __APP_RELEASE__ || undefined,

    // Crash reporting only. Performance spans are keyed by URL, which would reintroduce the
    // identifiers scrubbed above, and there's no performance question being asked yet that would
    // justify that trade. Stated explicitly even though no tracing integration is registered --
    // adding one later shouldn't silently start sampling.
    tracesSampleRate: 0,

    // Session replay records the screen. On an app showing balances and transaction history, that
    // is not something to enable by default, or quietly. No replay integration is registered
    // either; these are belt and braces.
    replaysSessionSampleRate: 0,
    replaysOnErrorSampleRate: 0,

    beforeBreadcrumb: scrubBreadcrumb,
    beforeSend: scrubEvent,
  });
}

/**
 * Reports a handled error the user already saw a message for. Use sparingly — an error the app
 * recovered from cleanly usually isn't worth an event.
 *
 * Never pass a caught value's message into `extra`: backend error messages are written for users
 * and can quote the data that failed validation.
 */
export function reportHandledError(error: unknown, context: string): void {
  if (!import.meta.env.VITE_SENTRY_DSN) return;
  Sentry.captureException(error, { tags: { context } });
}
