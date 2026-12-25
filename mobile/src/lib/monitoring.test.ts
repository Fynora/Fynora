import type { Breadcrumb, ErrorEvent } from '@sentry/react-native';
import * as Sentry from '@sentry/react-native';
import { Observe } from 'expo-observe';
import {
  redactMessage,
  redactPath,
  reportHandledError,
  reportHandledEvent,
  reportTransportFailure,
  scrubBreadcrumb,
  scrubEvent,
  scrubUrl,
} from './monitoring';

function transportFailure(code = 'ERR_NETWORK') {
  return Object.assign(new Error('Network Error'), { isAxiosError: true, code });
}

function serverError() {
  return Object.assign(new Error('Request failed'), {
    isAxiosError: true,
    response: { status: 500, data: {} },
  });
}

/*
 * These assert what must NEVER leave the device. Scrubbing that quietly stops working is
 * indistinguishable from scrubbing that works, so each case below names the specific leak it
 * prevents rather than just pinning current behaviour.
 */

describe('redactPath', () => {
  it('replaces account and transaction UUIDs', () => {
    const out = redactPath('/api/v1/transactions/3f2504e0-4f89-11d3-9a0c-0305e82c3301');
    expect(out).toBe('/api/v1/transactions/{id}');
    expect(out).not.toMatch(/3f2504e0/);
  });

  it('replaces long digit runs, which is what an account number looks like in a path', () => {
    expect(redactPath('/accounts/12345678901234')).toBe('/accounts/{n}'); // synthetic-ok: invented, and the assertion is that it gets redacted
  });

  it('hides a sealed pass code, which is the pass itself to whoever reads it', () => {
    expect(redactPath('/api/v1/passes/K7MPXRT4WD')).toBe('/api/v1/passes/{code}');
    expect(redactPath('/api/v1/passes/k7mpxrt4wd/seen')).toBe('/api/v1/passes/{code}/seen');
    expect(redactPath('/api/v1/passes/mine')).toBe('/api/v1/passes/mine');
    expect(redactPath('/api/v1/passes/answer')).toBe('/api/v1/passes/answer');
  });

  it('leaves the route shape intact so errors still group', () => {
    expect(redactPath('/api/v1/statement-imports/{id}/file')).toBe('/api/v1/statement-imports/{id}/file');
    expect(redactPath('/api/v1/dashboard/summary')).toBe('/api/v1/dashboard/summary');
  });

  // /api/v1 must survive -- redacting it would collapse every route into the same string.
  it('does not redact short numbers that carry no identity', () => {
    expect(redactPath('/api/v1/goals')).toBe('/api/v1/goals');
  });
});

describe('scrubUrl', () => {
  // The ledger search sends whatever the user typed. That can be a merchant, a landlord, or their
  // own name -- the single most sensitive free-text field in the app.
  it('drops the query string entirely', () => {
    const out = scrubUrl('https://api.example.com/api/v1/transactions?keyword=Dr%20Sharma%20clinic&page=0');
    expect(out).toBe('https://api.example.com/api/v1/transactions');
    expect(out).not.toMatch(/keyword|Sharma/i);
  });

  it('redacts identifiers in the remaining path', () => {
    expect(scrubUrl('https://api.example.com/api/v1/accounts/3f2504e0-4f89-11d3-9a0c-0305e82c3301'))
      .toBe('https://api.example.com/api/v1/accounts/{id}');
  });

  it('returns undefined for a non-string rather than coercing', () => {
    expect(scrubUrl(undefined)).toBeUndefined();
    expect(scrubUrl(null)).toBeUndefined();
    expect(scrubUrl(42)).toBeUndefined();
  });
});

describe('scrubBreadcrumb', () => {
  // Anything console.log'd while debugging a finance bug tends to be an amount or an account.
  it('drops console breadcrumbs wholesale', () => {
    const crumb: Breadcrumb = {
      category: 'console',
      message: 'balance for 3f2504e0 is 84210.55',
    };
    expect(scrubBreadcrumb(crumb)).toBeNull();
  });

  it('keeps only method, status and a scrubbed URL from a network breadcrumb', () => {
    const crumb: Breadcrumb = {
      category: 'xhr',
      data: {
        method: 'POST',
        status_code: 400,
        url: 'https://api.example.com/api/v1/transactions?keyword=rent',
        // Fields Sentry or a future version might attach:
        request_body: '{"amount":84210.55}',
        headers: { Authorization: 'Bearer secret-token' },
      },
    };

    const out = scrubBreadcrumb(crumb);
    expect(out?.data).toEqual({
      method: 'POST',
      status_code: 400,
      url: 'https://api.example.com/api/v1/transactions',
    });
    // Rebuilt rather than deleted key by key, so unknown fields can't survive.
    expect(JSON.stringify(out)).not.toMatch(/Bearer|secret-token|84210|rent/);
  });

  it('applies the same treatment to fetch breadcrumbs', () => {
    const out = scrubBreadcrumb({
      category: 'fetch',
      data: { method: 'GET', url: 'https://api.example.com/x?q=private' },
    });
    expect(out?.data?.url).toBe('https://api.example.com/x');
  });

  it('passes through breadcrumbs that carry no request data', () => {
    const crumb: Breadcrumb = { category: 'navigation', message: 'Login -> Dashboard' };
    expect(scrubBreadcrumb(crumb)).toEqual(crumb);
  });
});

/*
 * Error text is the one field the app does not fully write: a library, the runtime or the server can
 * quote the failing value in it. Every value below is invented.
 */
describe('redactMessage', () => {
  it('redacts a quoted narration, an account number and a grouped amount', () => {
    const out = redactMessage(
      "Could not parse amount 1,23,456.78 in narration 'UPI/ACME STORES/paid' for account 100000000001" // synthetic-ok: invented
    );
    expect(out).toBe("Could not parse amount {n} in narration '{redacted}' for account {n}");
  });

  it('redacts email addresses before UPI handles, so each keeps its own label', () => {
    expect(redactMessage('sent to someone@example.com and test.payee@okexample')).toBe(
      'sent to {email} and {upi}'
    );
  });

  it('redacts Indian mobile numbers with or without the country code', () => {
    expect(redactMessage('phone +91 9000000001 or 8000000002 rejected')).toBe( // synthetic-ok: invented
      'phone {phone} or {phone} rejected'
    );
  });

  it('redacts UUIDs whole, even when the last group is all digits', () => {
    expect(redactMessage('link 1b4e28ba-2fa1-11d2-883f-987654321012 failed')).toBe('link {id} failed'); // synthetic-ok: invented
  });

  it('redacts the response body a JSON parse error quotes', () => {
    expect(redactMessage('JSON Parse error: Unexpected token "Balance due 100000000001" is not valid JSON')).toBe( // synthetic-ok: invented
      'JSON Parse error: Unexpected token "{redacted}" is not valid JSON'
    );
    expect(redactMessage('Unexpected text `ACME STORES` here')).toBe('Unexpected text `{redacted}` here');
  });

  it('cuts a very long message before redacting it, and still redacts the part it keeps', () => {
    const out = redactMessage(`account 100000000001 ${'x'.repeat(5000)}`); // synthetic-ok: invented
    expect(out.startsWith('account {n} ')).toBe(true);
    expect(out.length).toBeLessThanOrEqual(2001);
    expect(out.endsWith('…')).toBe(true);
  });

  it('keeps short numbers and plain wording, so errors still read and group', () => {
    expect(redactMessage('Request failed with status code 500 on row 42')).toBe(
      'Request failed with status code 500 on row 42'
    );
    expect(redactMessage('Network Error')).toBe('Network Error');
  });
});

describe('scrubEvent: messages', () => {
  it('redacts every exception value and keeps the type and stack frames', () => {
    const frames = [{ filename: 'app:///index.bundle', function: 'parseRow', lineno: 12 }];
    const event = {
      exception: {
        values: [
          { type: 'Error', value: "narration 'ACME STORES' for 100000000001", stacktrace: { frames } }, // synthetic-ok: invented
          { type: 'TypeError', value: 'cause: someone@example.com' },
          { type: 'Error' },
        ],
      },
    } as unknown as ErrorEvent;

    const out = scrubEvent(event);

    expect(out.exception?.values?.map((v) => v.value)).toEqual([
      "narration '{redacted}' for {n}",
      'cause: {email}',
      undefined,
    ]);
    expect(out.exception?.values?.map((v) => v.type)).toEqual(['Error', 'TypeError', 'Error']);
    expect(out.exception?.values?.[0].stacktrace?.frames).toEqual(frames);
  });

  it('redacts a captured message and its log entry', () => {
    const event = {
      message: 'payee test.payee@okexample',
      logentry: { message: 'account %s', params: ['100000000001', 7] }, // synthetic-ok: invented
    } as unknown as ErrorEvent;

    const out = scrubEvent(event);

    expect(out.message).toBe('payee {upi}');
    expect(out.logentry).toEqual({ message: 'account %s', params: ['{n}', 7] });
  });

  it('redacts the message of a breadcrumb that records an earlier error', () => {
    const event = {
      breadcrumbs: [{ category: 'sentry.event', level: 'error', message: "Error: row 'ACME STORES'" }],
    } as unknown as ErrorEvent;

    expect(scrubEvent(event).breadcrumbs).toEqual([
      { category: 'sentry.event', level: 'error', message: "Error: row '{redacted}'" },
    ]);
  });

  it('copes with an exception list that is missing or empty', () => {
    expect(scrubEvent({ exception: {} } as unknown as ErrorEvent)).toEqual({ exception: {} });
    expect(scrubEvent({ exception: { values: [] } } as unknown as ErrorEvent)).toEqual({
      exception: { values: [] },
    });
  });
});

describe('scrubEvent: other fields', () => {
  it('keeps file, function and line on stack frames but drops variables and source lines', () => {
    const event = {
      exception: {
        values: [
          {
            type: 'Error',
            value: 'x',
            stacktrace: {
              frames: [
                {
                  filename: 'https://app.example.com/ledger?q=ACME',
                  abs_path: 'https://app.example.com/ledger#token=abc',
                  function: 'parseRow',
                  lineno: 12,
                  colno: 4,
                  vars: { narration: 'ACME STORES' },
                  pre_context: ['const narration = row.narration;'],
                  context_line: 'throw new Error(narration);',
                  post_context: ['}'],
                },
              ],
            },
          },
        ],
      },
    } as unknown as ErrorEvent;

    const frame = scrubEvent(event).exception?.values?.[0].stacktrace?.frames?.[0];

    expect(frame).toEqual({
      filename: 'https://app.example.com/ledger',
      abs_path: 'https://app.example.com/ledger',
      function: 'parseRow',
      lineno: 12,
      colno: 4,
    });
  });

  it('scrubs frames on thread stack traces too', () => {
    const event = {
      threads: { values: [{ stacktrace: { frames: [{ function: 'f', vars: { a: 'ACME' } }] } }] },
    } as unknown as ErrorEvent;

    expect(scrubEvent(event).threads?.values?.[0].stacktrace?.frames).toEqual([{ function: 'f' }]);
  });

  it('clears extras, which nothing in the app sets', () => {
    const event = { extra: { row: 'ACME STORES 100000000001' } } as unknown as ErrorEvent; // synthetic-ok: invented
    expect(scrubEvent(event).extra).toBeUndefined();
  });
});

describe('scrubBreadcrumb: touches', () => {
  // The SDK names a touched element by its accessibilityLabel, and this app builds labels from data.
  const path = [
    { name: 'PaymentRow', element: 'View', file: 'PaymentRow.tsx', label: 'Invoice for payment 100000000001' }, // synthetic-ok: invented
    { name: 'PaymentList', file: 'PaymentList.tsx', label: 'Payments to ACME STORES' },
  ];

  it('rebuilds a touch breadcrumb from the component path, without labels', () => {
    const crumb = {
      category: 'touch',
      level: 'info',
      message: 'Touch event within element: Invoice for payment 100000000001', // synthetic-ok: invented
      data: { path },
    } as Breadcrumb;

    expect(scrubBreadcrumb(crumb)).toEqual({
      category: 'touch',
      level: 'info',
      message: 'Touch event within element: PaymentRow (PaymentRow.tsx)',
      data: {
        path: [
          { name: 'PaymentRow', element: 'View', file: 'PaymentRow.tsx' },
          { name: 'PaymentList', file: 'PaymentList.tsx' },
        ],
      },
    });
  });

  it('rebuilds a rage-tap breadcrumb the same way and keeps the tap count', () => {
    const crumb = {
      category: 'ui.multiClick',
      message: 'Payments to ACME STORES',
      data: { clickCount: 4, metric: true, route: 'Payments', node: { attributes: { 'sentry-label': 'ACME' } }, path },
    } as Breadcrumb;

    const out = scrubBreadcrumb(crumb);

    expect(out?.message).toBe('PaymentRow (PaymentRow.tsx)');
    expect(out?.data).toEqual({ clickCount: 4, metric: true, path: expect.any(Array) });
    expect(JSON.stringify(out)).not.toMatch(/ACME|100000000001/); // synthetic-ok: invented
  });

  it('says unknown when the path is missing', () => {
    expect(scrubBreadcrumb({ category: 'touch', message: 'Touch event within element: ACME' })?.message).toBe(
      'Touch event within element: unknown'
    );
  });
});

describe('scrubEvent: details context', () => {
  it('redacts string values in the details context and keeps numbers', () => {
    const event = { contexts: { details: { stage: 'send to test.payee@okexample', count: 2 } } } as unknown as ErrorEvent;
    expect(scrubEvent(event).contexts?.details).toEqual({ stage: 'send to {upi}', count: 2 });
  });
});

describe('scrubEvent', () => {
  // The worst case: registration sends email, phone, and a plaintext password, and a crash there
  // is both likely and maximally sensitive.
  it('strips the request body from a failed registration', () => {
    const event = {
      request: {
        method: 'POST',
        url: 'https://api.example.com/api/v1/auth/register',
        data: { email: 'someone@example.com', password: 'hunter2', phoneNumber: '+910000000000' }, // synthetic-ok: invented payload proving it never leaves
        headers: { Authorization: 'Bearer secret-token' },
      },
    } as unknown as ErrorEvent;

    const out = scrubEvent(event);

    expect(out.request).toEqual({
      method: 'POST',
      url: 'https://api.example.com/api/v1/auth/register',
    });
    expect(JSON.stringify(out)).not.toMatch(/hunter2|someone@example|Bearer/);
  });

  it('removes user identity even if something attached it', () => {
    const event = {
      user: { email: 'someone@example.com', id: 'user-1', ip_address: '203.0.113.7' },
    } as unknown as ErrorEvent;

    expect(scrubEvent(event).user).toBeUndefined();
  });

  it('scrubs breadcrumbs carried on the event, not just live ones', () => {
    const event = {
      breadcrumbs: [
        { category: 'console', message: 'account 12345678901 balance' }, // synthetic-ok: invented, asserted to be dropped
        { category: 'xhr', data: { method: 'GET', url: 'https://api.example.com/t?keyword=rent' } },
      ],
    } as unknown as ErrorEvent;

    const out = scrubEvent(event);

    // The console crumb is dropped, not merely emptied.
    expect(out.breadcrumbs).toHaveLength(1);
    expect(JSON.stringify(out)).not.toMatch(/keyword|rent|12345678901/);
  });

  it('leaves an event with nothing sensitive untouched', () => {
    const event = { message: 'Something failed' } as unknown as ErrorEvent;
    expect(scrubEvent(event)).toEqual({ message: 'Something failed' });
  });
});

describe('reportHandledError', () => {
  const capture = Sentry.captureException as jest.Mock;
  const observeReport = Observe.reportError as jest.Mock;
  const original = process.env.EXPO_PUBLIC_SENTRY_DSN;

  beforeEach(() => {
    capture.mockClear();
    observeReport.mockClear();
    process.env.EXPO_PUBLIC_SENTRY_DSN = 'https://example.invalid/1';
  });

  afterEach(() => {
    if (original === undefined) delete process.env.EXPO_PUBLIC_SENTRY_DSN;
    else process.env.EXPO_PUBLIC_SENTRY_DSN = original;
  });

  it('tags the context and attaches details as their own Sentry context', () => {
    const err = new Error('x');

    reportHandledError(err, 'some-context', { sendsThisSession: 2, lastSendOutcome: 'answered' });

    expect(capture).toHaveBeenCalledWith(err, {
      tags: { context: 'some-context' },
      contexts: { details: { sendsThisSession: 2, lastSendOutcome: 'answered' } },
    });
  });

  it('sends no contexts key at all when there are no details', () => {
    const err = new Error('x');

    reportHandledError(err, 'some-context');

    expect(capture).toHaveBeenCalledWith(err, { tags: { context: 'some-context' } });
  });

  it('sends nothing to Sentry when it has no DSN', () => {
    delete process.env.EXPO_PUBLIC_SENTRY_DSN;

    reportHandledError(new Error('x'), 'some-context', { a: 1 });

    expect(capture).not.toHaveBeenCalled();
  });

  it('never reports the error to Expo Observe, which cannot scrub its text', () => {
    reportHandledError(new Error('x'), 'some-context', { a: 1 });
    delete process.env.EXPO_PUBLIC_SENTRY_DSN;
    reportHandledError(new Error('x'), 'some-context');

    expect(observeReport).not.toHaveBeenCalled();
  });
});

describe('reportTransportFailure', () => {
  const capture = Sentry.captureMessage as jest.Mock;
  const original = process.env.EXPO_PUBLIC_SENTRY_DSN;

  beforeEach(() => {
    capture.mockClear();
    process.env.EXPO_PUBLIC_SENTRY_DSN = 'https://example.invalid/1';
  });

  afterEach(() => {
    if (original === undefined) delete process.env.EXPO_PUBLIC_SENTRY_DSN;
    else process.env.EXPO_PUBLIC_SENTRY_DSN = original;
  });

  // Each case below uses its own context string -- the rate limit is keyed per context (see the
  // throttle test at the bottom), and module state persists across `it()` blocks in the same file,
  // so reusing a context here would make an earlier test's report silently swallow this one's.

  it('reports a transport failure with its code and, when tracked, its duration', () => {
    const startedAt = Date.now() - 1234;
    reportTransportFailure(transportFailure('ECONNABORTED'), 'test:duration-case', startedAt);

    expect(capture).toHaveBeenCalledWith('Request never got a response', {
      level: 'info',
      tags: { context: 'transport-failure' },
      contexts: {
        details: expect.objectContaining({
          context: 'test:duration-case',
          code: 'ECONNABORTED',
          durationMs: expect.any(Number),
        }),
      },
    });
  });

  it('omits durationMs when the caller did not track a start time', () => {
    reportTransportFailure(transportFailure(), 'test:no-duration-case');

    const details = capture.mock.calls[0][1].contexts.details;
    expect(details).not.toHaveProperty('durationMs');
  });

  it('does not report a real server response -- that is the server’s own problem, not a transport failure', () => {
    reportTransportFailure(serverError(), 'test:server-error-case');
    expect(capture).not.toHaveBeenCalled();
  });

  it('does not report a deliberate cancel', () => {
    const canceled = Object.assign(new Error('canceled'), { isAxiosError: true, code: 'ERR_CANCELED' });
    reportTransportFailure(canceled, 'test:cancel-case');
    expect(capture).not.toHaveBeenCalled();
  });

  it('does not report a plain, non-axios error', () => {
    reportTransportFailure(new Error('boom'), 'test:non-axios-case');
    expect(capture).not.toHaveBeenCalled();
  });

  // The reason this exists at all: an outage fails every in-flight request on a screen, and a
  // person staring at a dead screen retries. Without this, one bad minute files dozens of
  // near-identical events for the same context instead of one.
  it('rate-limits repeats for the same context, but not across different contexts', () => {
    reportTransportFailure(transportFailure(), 'test:throttle-case');
    expect(capture).toHaveBeenCalledTimes(1);

    reportTransportFailure(transportFailure(), 'test:throttle-case');
    expect(capture).toHaveBeenCalledTimes(1); // same context, well inside the window -- suppressed

    reportTransportFailure(transportFailure(), 'test:throttle-case-other-context');
    expect(capture).toHaveBeenCalledTimes(2); // a different context is not affected by the first
  });

  it('does nothing when Sentry has no DSN', () => {
    delete process.env.EXPO_PUBLIC_SENTRY_DSN;
    reportTransportFailure(transportFailure(), 'test:no-dsn-case');
    expect(capture).not.toHaveBeenCalled();
  });
});

describe('reportHandledEvent', () => {
  const capture = Sentry.captureMessage as jest.Mock;
  const original = process.env.EXPO_PUBLIC_SENTRY_DSN;

  beforeEach(() => {
    capture.mockClear();
    process.env.EXPO_PUBLIC_SENTRY_DSN = 'https://example.invalid/1';
  });

  afterEach(() => {
    if (original === undefined) delete process.env.EXPO_PUBLIC_SENTRY_DSN;
    else process.env.EXPO_PUBLIC_SENTRY_DSN = original;
  });

  it('sends an info-level message tagged with the context and carrying the details', () => {
    reportHandledEvent('something happened', 'some-context', { count: 2 });

    expect(capture).toHaveBeenCalledWith('something happened', {
      level: 'info',
      tags: { context: 'some-context' },
      contexts: { details: { count: 2 } },
    });
  });

  it('sends no contexts key when there are no details', () => {
    reportHandledEvent('something happened', 'some-context');

    expect(capture).toHaveBeenCalledWith('something happened', {
      level: 'info',
      tags: { context: 'some-context' },
    });
  });

  it('does nothing when Sentry has no DSN', () => {
    delete process.env.EXPO_PUBLIC_SENTRY_DSN;

    reportHandledEvent('something happened', 'some-context');

    expect(capture).not.toHaveBeenCalled();
  });
});
