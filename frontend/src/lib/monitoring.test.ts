import { afterEach, describe, it, expect, vi } from 'vitest';
import * as Sentry from '@sentry/react';
import type { Breadcrumb, ErrorEvent } from '@sentry/react';
import { NO_DATA_COLLECTION, initMonitoring, redactMessage, redactPath, scrubBreadcrumb, scrubEvent, scrubUrl } from './monitoring';

// Only `init` is replaced: the point is to read the options it is handed, not to start a client
// that would try to reach Sentry.
vi.mock('@sentry/react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sentry/react')>()),
  init: vi.fn(),
}));

/*
 * Ported from mobile/src/lib/monitoring.test.ts, plus the navigation case that has no mobile
 * counterpart (a native app has no URL to leak).
 *
 * These assert what must NEVER leave the browser. Scrubbing that quietly stops working is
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
  it('drops console breadcrumbs wholesale', () => {
    const crumb: Breadcrumb = { category: 'console', message: 'balance for 3f2504e0 is 84210.55' };
    expect(scrubBreadcrumb(crumb)).toBeNull();
  });

  it('keeps only method, status and a scrubbed URL from a network breadcrumb', () => {
    const out = scrubBreadcrumb({
      category: 'xhr',
      data: {
        method: 'POST',
        status_code: 400,
        url: 'https://api.example.com/api/v1/transactions?keyword=rent',
        request_body: '{"amount":84210.55}',
        headers: { Authorization: 'Bearer secret-token' },
      },
    });

    expect(out?.data).toEqual({
      method: 'POST',
      status_code: 400,
      url: 'https://api.example.com/api/v1/transactions',
    });
    expect(JSON.stringify(out)).not.toMatch(/Bearer|secret-token|84210|rent/);
  });

  /*
   * WEB-ONLY, and the reason this file is not a straight copy of the mobile one.
   *
   * Ledger.tsx keeps the transaction search term in `?q=` and ResetPassword.tsx reads a live
   * password-reset token from `?token=`. Sentry's navigation breadcrumbs carry full `from`/`to`
   * URLs, and mobile's scrubBreadcrumb passes navigation crumbs through untouched because on
   * native they are just screen names. Porting it verbatim would have shipped both to a third
   * party on every crash.
   */
  it('drops the query string from navigation breadcrumbs, which carry the ledger search term', () => {
    const out = scrubBreadcrumb({
      category: 'navigation',
      data: {
        from: '/app/transactions?q=Dr%20Sharma%20clinic',
        to: '/app/accounts/3f2504e0-4f89-11d3-9a0c-0305e82c3301',
      },
    });

    expect(out?.data).toEqual({
      from: '/app/transactions',
      to: '/app/accounts/{id}',
    });
    expect(JSON.stringify(out)).not.toMatch(/Sharma|3f2504e0/i);
  });

  it('drops a password-reset token out of a navigation breadcrumb', () => {
    const out = scrubBreadcrumb({
      category: 'navigation',
      data: { from: '/login', to: '/reset-password?token=live-reset-token-value' }, // synthetic-ok: invented, asserted to be removed
    });

    expect(out?.data?.to).toBe('/reset-password');
    expect(JSON.stringify(out)).not.toMatch(/live-reset-token-value/);
  });

  it('passes through breadcrumbs that carry no request data', () => {
    const crumb: Breadcrumb = { category: 'ui.click', message: 'div.card > button.close' };
    expect(scrubBreadcrumb(crumb)).toEqual(crumb);
  });

  // A click breadcrumb's selector includes the aria-label, and this app's labels name merchants
  // and amounts ("Edit the Groceries limit, now ..."). Quoted attribute values are redacted.
  it('redacts quoted attribute values in a click selector', () => {
    const crumb: Breadcrumb = { category: 'ui.click', message: 'button[aria-label="Delete ACME STORES"]' };
    expect(scrubBreadcrumb(crumb)).toEqual({ category: 'ui.click', message: 'button[aria-label]' });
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

describe('scrubBreadcrumb: click selectors', () => {
  // Sentry always puts aria-label, title and alt into a click selector, and this app's labels are
  // built from merchant names, category names and amounts. Every value below is invented.
  it.each([
    ['a merchant name', 'button[aria-label="Delete ACME STORES"]', 'button[aria-label]'],
    ['a category and amount', 'div.row > button[aria-label="Edit the Groceries limit, now ₹15,000"]', 'div.row > button[aria-label]'],
    ['a title', 'span[title="Paid to ACME STORES"]', 'span[title]'],
    ['an alt', 'img[alt="ACME STORES logo"]', 'img[alt]'],
    ['a value cut off by the length limit', 'button[type="button"][aria-label="Show the 12 transactions for ACME ST', 'button[type="{redacted}"][aria-label]'],
  ])('drops the value of %s and keeps the attribute name', (_, message, expected) => {
    expect(scrubBreadcrumb({ category: 'ui.click', message })?.message).toBe(expected);
  });

  it('applies to key presses as well as clicks', () => {
    expect(scrubBreadcrumb({ category: 'ui.input', message: 'input[aria-label="Search ACME"]' })?.message).toBe(
      'input[aria-label]'
    );
  });
});

describe('scrubEvent', () => {
  it('strips the request body from a failed registration', () => {
    const event = {
      request: {
        method: 'POST',
        url: 'https://app.example.com/register',
        data: { email: 'someone@example.com', password: 'hunter2', phoneNumber: '+910000000000' }, // synthetic-ok: invented payload proving it never leaves
        headers: { Authorization: 'Bearer secret-token' },
      },
    } as unknown as ErrorEvent;

    const out = scrubEvent(event);

    expect(out.request).toEqual({ method: 'POST', url: 'https://app.example.com/register' });
    expect(JSON.stringify(out)).not.toMatch(/hunter2|someone@example|Bearer/);
  });

  /** On web, request.url is the PAGE url -- so a crash while searching the ledger would otherwise
   *  ship the search term as part of the event itself, not just as a breadcrumb. */
  it('drops the query string from the page URL an event was raised on', () => {
    const event = {
      request: { method: 'GET', url: 'https://app.example.com/app/transactions?q=landlord%20payment' },
    } as unknown as ErrorEvent;

    expect(scrubEvent(event).request?.url).toBe('https://app.example.com/app/transactions');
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
        { category: 'navigation', data: { from: '/x', to: '/app/transactions?q=rent' } },
      ],
    } as unknown as ErrorEvent;

    const out = scrubEvent(event);

    // The console crumb is dropped, not merely emptied.
    expect(out.breadcrumbs).toHaveLength(1);
    expect(JSON.stringify(out)).not.toMatch(/rent|12345678901/);
  });

  it('leaves an event with nothing sensitive untouched', () => {
    const event = { message: 'Something failed' } as unknown as ErrorEvent;
    expect(scrubEvent(event)).toEqual({ message: 'Something failed' });
  });
});

describe('initMonitoring data collection', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.mocked(Sentry.init).mockClear();
  });

  it('starts Sentry with every automatic collection category switched off', () => {
    vi.stubEnv('VITE_SENTRY_DSN', 'https://key@example.invalid/1');
    // Injected by the build (vite.config.ts), so it does not exist under vitest.
    vi.stubGlobal('__APP_RELEASE__', 'test-release');
    initMonitoring();

    expect(Sentry.init).toHaveBeenCalledTimes(1);
    const options = vi.mocked(Sentry.init).mock.calls[0][0] as Record<string, unknown>;
    expect(options.dataCollection).toBe(NO_DATA_COLLECTION);
    // Sentry 11 removed this option and Sentry 10 ignores it once dataCollection is set, so a
    // copy left in would read as protection while doing nothing.
    expect(options).not.toHaveProperty('sendDefaultPii');
  });

  it('is read by the installed Sentry as collecting nothing automatically', () => {
    vi.stubEnv('VITE_SENTRY_DSN', 'https://key@example.invalid/1');
    vi.stubGlobal('__APP_RELEASE__', 'test-release');
    initMonitoring();
    const options = vi.mocked(Sentry.init).mock.calls[0][0] as Record<string, unknown>;

    // A real client built from the options init was given, so this checks what the SDK in
    // node_modules RESOLVES them to, not what we typed. That is the part that went wrong twice
    // while writing this: Sentry 11 silently collects everything if the option is dropped, and
    // Sentry 10 treats a boolean `httpHeaders: false` as "not set" and collects headers.
    const client = new Sentry.BrowserClient({
      ...options,
      integrations: [],
      stackParser: Sentry.defaultStackParser,
      transport: () => ({ send: () => Promise.resolve({}), flush: () => Promise.resolve(true) }),
    } as ConstructorParameters<typeof Sentry.BrowserClient>[0]);
    const resolved = client.getDataCollectionOptions();

    expect(resolved.userInfo).toBe(false);
    expect(resolved.cookies).toBe(false);
    expect(resolved.httpHeaders.request).toBe(false);
    expect(resolved.httpHeaders.response).toBe(false);
    expect(resolved.httpBodies).toEqual([]);
    expect(resolved.urlQueryParams).toBe(false);
    expect(resolved.graphQL).toEqual({ document: false, variables: false });
    expect(resolved.genAI).toEqual({ inputs: false, outputs: false });
    expect(resolved.databaseQueryData).toBe(false);
    expect(resolved.stackFrameVariables).toBe(false);
  });

  it('turns off identity, cookies, headers in both directions, bodies and query strings', () => {
    expect(NO_DATA_COLLECTION.userInfo).toBe(false);
    expect(NO_DATA_COLLECTION.cookies).toBe(false);
    expect(NO_DATA_COLLECTION.urlQueryParams).toBe(false);
    expect(NO_DATA_COLLECTION.httpBodies).toEqual([]);
    // The object form, not a bare `false`: Sentry 10 reads `.request` off whatever it is given
    // and treats a missing value as "collect", so a boolean here would switch headers back on.
    expect(NO_DATA_COLLECTION.httpHeaders).toEqual({ request: false, response: false });
  });

  it('does not start Sentry at all without a DSN', () => {
    vi.stubEnv('VITE_SENTRY_DSN', '');
    initMonitoring();
    expect(Sentry.init).not.toHaveBeenCalled();
  });
});

describe('a sealed pass code', () => {
  // Whoever holds the code can use the pass. The query string is dropped already; this is the API path.
  it('is hidden in addresses, and the other pass addresses are left alone', () => {
    expect(scrubUrl('https://api.test/api/v1/passes/K7MPXRT4WD')).toBe('https://api.test/api/v1/passes/{code}');
    expect(scrubUrl('/api/v1/passes/K7MPXRT4WD/seen')).toBe('/api/v1/passes/{code}/seen');
    expect(scrubUrl('/pass?c=K7MPXRT4WD')).toBe('/pass');
    expect(scrubUrl('/api/v1/passes/mine')).toBe('/api/v1/passes/mine');
  });
});
