import { act, render, screen, fireEvent, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import * as DocumentPicker from 'expo-document-picker';
import { ImportScreen } from './ImportScreen';
import { accountsApi, categoriesApi, importApi, statementImportsApi } from '../../api/endpoints';
import type { DetectedAccountInfo, ImportSummary, StagedRow } from '../../types';

// The re-import arrival path is exercised by most of this file, so every staging/upload call is a
// stub those tests never expect to be reached -- stageCsv/stagePdf are configured per-test only by
// the fresh-upload describe block below.
jest.mock('../../api/endpoints', () => ({
  accountsApi: { list: jest.fn() },
  categoriesApi: { list: jest.fn() },
  importApi: {
    listSessions: jest.fn(),
    getSession: jest.fn(),
    discardSession: jest.fn(),
    stageCsv: jest.fn(),
    stagePdf: jest.fn(),
    confirm: jest.fn(),
    confirmMulti: jest.fn(),
  },
  statementImportsApi: { confirmReimport: jest.fn() },
}));

// Unconfigured by default -- most of this file's tests arrive via the reimport path, never
// reaching handlePick, so DocumentPicker only needs to exist for statementFile.ts's static import
// to resolve. The fresh-upload describe block below configures it per test.
jest.mock('expo-document-picker', () => ({ getDocumentAsync: jest.fn() }));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

// A controllable stand-in for useRoute -- StatementHistoryScreen.test.tsx's file-level
// jest.mock('@react-navigation/native') pattern, extended with the one hook this screen calls that
// screen didn't. mockNavigate (Track C/C6) is a plain jest.fn(): this screen only ever calls
// navigate() to leave, never asserts on the result of being navigated TO, so nothing here needs
// the shared-getParent()-stub shape the More-stack screens' own test files use.
let mockRouteParams: { reimport?: unknown } | undefined;
const mockNavigate = jest.fn();
jest.mock('@react-navigation/native', () => ({
  useRoute: () => ({ params: mockRouteParams }),
  useNavigation: () => ({ navigate: mockNavigate }),
}));

const api = {
  accounts: accountsApi as jest.Mocked<typeof accountsApi>,
  categories: categoriesApi as jest.Mocked<typeof categoriesApi>,
  import: importApi as jest.Mocked<typeof importApi>,
  statements: statementImportsApi as jest.Mocked<typeof statementImportsApi>,
};

function stagedRow(description: string): StagedRow {
  return {
    date: '2026-07-10',
    description,
    amount: 45,
    type: 'EXPENSE',
    suggestedCategory: 'Transport',
    categorySource: 'rule',
    ruleId: null,
    likelyDuplicate: false,
    referenceNumber: null,
    balanceAfter: null,
    duplicateMatch: null,
    rowPosition: null,
    categoryConfidence: null,
  };
}

// Every field a fresh render actually touches (detected?.suggestedName etc., all optional-chained)
// is happy with an empty object -- nothing in this file's flow reaches matchExistingAccount, the one
// reader that needs `.bank`.
const detected = {} as DetectedAccountInfo;

function reimportParams(statementImportId: string, nonce: number) {
  return {
    reimport: {
      statementImportId,
      accountId: 'acct-1',
      accountName: 'HDFC Savings',
      staging: {
        rows: [stagedRow(`row for ${statementImportId}`)],
        totalParsed: 1,
        flaggedDuplicates: 0,
        detectedAccount: detected,
        unparseableRows: [],
      },
      nonce,
    },
  };
}

function tree() {
  return (
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}>
      <ImportScreen />
    </QueryClientProvider>
  );
}

async function settle() {
  await act(async () => {});
}

async function pressImport() {
  fireEvent.press(await screen.findByText(/^Import \d+ transaction/));
  await settle();
}

describe('ImportScreen — re-import confirm attempt key', () => {
  beforeEach(() => {
    mockRouteParams = undefined;
    mockNavigate.mockClear();
    api.accounts.list.mockReset().mockResolvedValue([]);
    api.categories.list.mockReset().mockResolvedValue([]);
    api.import.listSessions.mockReset().mockResolvedValue([]);
    api.statements.confirmReimport.mockReset();
  });

  /**
   * B1's idempotency key is meant to identify one confirm ATTEMPT, kept only so a retry of that
   * same attempt is recognised rather than double-imported (confirmReimport's failed-attempt
   * branch deliberately keeps it — see runConfirm's own comment). The bug: the reimport-arrival
   * block reset every other piece of review state on a new nonce but not this ref, and the ref
   * survives a round trip through the Statement History tab because React Navigation keeps tab
   * screens mounted. A second, completely unconfirmed re-import of a DIFFERENT statement then
   * reused the first one's key -- and claimReimportAttempt on the backend
   * (StatementImportService.java) looks a key up by (user, key) alone, with no statementImportId
   * in the lookup, so it answers "already confirmed" for a re-import that was never even attempted.
   *
   * Reproduced here without a real backend by having the mock enforce that same (user-implicit,
   * key)-only uniqueness rule that claimReimportAttempt enforces, and by having the FIRST call
   * both succeed server-side and still reject the promise -- exactly the "commit landed, response
   * lost" case idempotency keys exist for in the first place (ReimportIdempotencyIT's own target
   * scenario), which is what leaves attemptKey.current holding a key the server has already used.
   */
  it('mints a fresh key for a different re-import rather than reusing one from an earlier failed attempt', async () => {
    const claimedKeys = new Set<string>();
    api.statements.confirmReimport.mockImplementation(async (id, payload) => {
      const key = (payload as { idempotencyKey?: string }).idempotencyKey;
      if (key) {
        if (claimedKeys.has(key)) throw Object.assign(new Error('conflict'), { isConflict: true });
        claimedKeys.add(key);
      }
      if (id === 'stmt-1') {
        // The server committed this claim (recorded above) but the client never sees a response.
        throw new Error('response lost in transit');
      }
      return {
        imported: 1, skipped: 0, duplicatesDetected: 0, transfersIdentified: 0, newMerchantsLearned: 0,
        accountsCreated: [], productsCreated: {}, categoriesAssigned: {}, warnings: [],
        account: null, totalCredits: 0, totalDebits: 45, statementOpeningBalance: null,
        statementClosingBalance: null, statementPeriodStart: null, statementPeriodEnd: null,
        importDurationMs: 1, source: 'reimport',
      };
    });

    mockRouteParams = reimportParams('stmt-1', 1);
    const view = render(tree());
    await pressImport();

    // The first (failed, but server-committed) attempt.
    expect(api.statements.confirmReimport).toHaveBeenCalledTimes(1);
    expect(await screen.findByText(/could not complete the import/i)).toBeTruthy();

    // Arriving at a SECOND, unrelated re-import -- the reachable path is a fresh nonce from
    // History, not a remount, since React Navigation keeps this tab's screen mounted.
    mockRouteParams = reimportParams('stmt-2', 2);
    view.rerender(tree());
    await settle();
    await pressImport();

    expect(api.statements.confirmReimport).toHaveBeenCalledTimes(2);
    const [firstCall, secondCall] = api.statements.confirmReimport.mock.calls;
    expect(firstCall[0]).toBe('stmt-1');
    expect(secondCall[0]).toBe('stmt-2');
    expect(secondCall[1].idempotencyKey).toBeTruthy();
    // The actual bug: without the fix this is the SAME key as the first, doomed attempt, and the
    // mock's claimedKeys check rejects it exactly as the real backend would.
    expect(secondCall[1].idempotencyKey).not.toBe(firstCall[1].idempotencyKey);
    expect(await screen.findByText('Import complete')).toBeTruthy();
  });

  /**
   * Bug fix: this screen never sent the detected statement period at all, even though it already
   * fetches it and shows it on screen ("detected.statementPeriodStart to ...End" a few lines
   * below the review table). ImportController's Free-tier 31-day statement-period cap reads this
   * field off the confirm request -- a missing period is treated as "never block" (same "carried,
   * not dropped" rule a statement with nothing printed gets) -- so this client could never be
   * gated at all, only the web one, for the identical statement.
   */
  it('sends the detected statement period on confirm, not just the balances', async () => {
    api.statements.confirmReimport.mockResolvedValue({
      imported: 1, skipped: 0, duplicatesDetected: 0, transfersIdentified: 0, newMerchantsLearned: 0,
      accountsCreated: [], productsCreated: {}, categoriesAssigned: {}, warnings: [],
      account: null, totalCredits: 0, totalDebits: 45, statementOpeningBalance: null,
      statementClosingBalance: null, statementPeriodStart: null, statementPeriodEnd: null,
      importDurationMs: 1, source: 'reimport',
    } as never);
    mockRouteParams = {
      reimport: {
        statementImportId: 'stmt-period',
        accountId: 'acct-1',
        accountName: 'HDFC Savings',
        staging: {
          rows: [stagedRow('row for stmt-period')],
          totalParsed: 1,
          flaggedDuplicates: 0,
          detectedAccount: { statementPeriodStart: '2026-01-01', statementPeriodEnd: '2026-03-31' } as DetectedAccountInfo,
          unparseableRows: [],
        },
        nonce: 1,
      },
    };
    render(tree());

    await pressImport();

    expect(api.statements.confirmReimport).toHaveBeenCalledTimes(1);
    const [, payload] = api.statements.confirmReimport.mock.calls[0];
    expect(payload).toMatchObject({ statementPeriodStart: '2026-01-01', statementPeriodEnd: '2026-03-31' });
  });
});

describe('ImportScreen — Cancel disabled during confirm', () => {
  beforeEach(() => {
    mockRouteParams = undefined;
    mockNavigate.mockClear();
    api.accounts.list.mockReset().mockResolvedValue([]);
    api.categories.list.mockReset().mockResolvedValue([]);
    api.import.listSessions.mockReset().mockResolvedValue([]);
    api.statements.confirmReimport.mockReset();
  });

  // Otherwise a tap on "Cancel" while confirmReimport() is still in flight resets every piece of
  // review state (sessionId, rows, attemptKey) and returns to the upload step -- and if the stale
  // request then succeeds, its own success path (setStep('summary')) lands afterward and yanks the
  // screen forward to a completed import the user believed they'd cancelled, even though the
  // transactions were already committed server-side. Mirrors frontend/src/pages/Import.tsx's own
  // `disabled={confirming}` guard on its "Cancel Import" button, which mobile lacked.
  it('disables Cancel while confirmReimport() is in flight', async () => {
    let resolveConfirm!: (v: ImportSummary) => void;
    api.statements.confirmReimport.mockReturnValue(
      new Promise((resolve) => { resolveConfirm = resolve; })
    );
    mockRouteParams = reimportParams('stmt-1', 1);
    render(tree());

    await pressImport();

    expect(
      screen.getByRole('button', { name: 'Cancel' }).props.accessibilityState.disabled
    ).toBe(true);

    await act(async () => {
      resolveConfirm({
        imported: 1, skipped: 0, duplicatesDetected: 0, transfersIdentified: 0, newMerchantsLearned: 0,
        accountsCreated: [], productsCreated: {}, categoriesAssigned: {}, warnings: [],
        account: null, totalCredits: 0, totalDebits: 45, statementOpeningBalance: null,
        statementClosingBalance: null, statementPeriodStart: null, statementPeriodEnd: null,
        importDurationMs: 1, source: 'reimport',
      });
    });
  });
});

/**
 * Track C/C6: depended on C4's Ledger drill-through filters existing at all -- without them this
 * would land on the whole, unfiltered ledger, no more useful than the Transactions tab a user
 * could already reach on their own.
 */
describe('ImportScreen — "View in Ledger" (Track C/C6)', () => {
  beforeEach(() => {
    mockRouteParams = undefined;
    mockNavigate.mockClear();
    api.accounts.list.mockReset().mockResolvedValue([]);
    api.categories.list.mockReset().mockResolvedValue([]);
    api.import.listSessions.mockReset().mockResolvedValue([]);
    api.statements.confirmReimport.mockReset();
  });

  async function reachSummary(summary: Record<string, unknown>) {
    api.statements.confirmReimport.mockResolvedValue(summary as never);
    mockRouteParams = reimportParams('stmt-1', 1);
    render(tree());
    await pressImport();
    await screen.findByText('Import complete');
  }

  it('filters by the confirmed account and the statement\'s own period', async () => {
    await reachSummary({
      imported: 1, skipped: 0, duplicatesDetected: 0, transfersIdentified: 0, newMerchantsLearned: 0,
      accountsCreated: [], productsCreated: {}, categoriesAssigned: {}, warnings: [],
      account: { id: 'acct-1', name: 'HDFC Savings' }, totalCredits: 0, totalDebits: 45,
      statementOpeningBalance: null, statementClosingBalance: null,
      statementPeriodStart: '2026-07-01', statementPeriodEnd: '2026-07-31',
      importDurationMs: 1, source: 'reimport',
    });

    fireEvent.press(screen.getByText('View in Ledger'));

    expect(mockNavigate).toHaveBeenCalledWith('Transactions', {
      filters: expect.objectContaining({
        accountId: 'acct-1', dateFrom: '2026-07-01', dateTo: '2026-07-31',
        label: 'HDFC Savings · 2026-07-01 to 2026-07-31',
      }),
    });
  });

  // ImportSummary.account is nullable (see the type's own comment) -- must degrade to an
  // unfiltered-by-account Ledger rather than crash reading `.id` off null.
  it('still opens the Ledger when the confirm response carries no account', async () => {
    await reachSummary({
      imported: 1, skipped: 0, duplicatesDetected: 0, transfersIdentified: 0, newMerchantsLearned: 0,
      accountsCreated: [], productsCreated: {}, categoriesAssigned: {}, warnings: [],
      account: null, totalCredits: 0, totalDebits: 45,
      statementOpeningBalance: null, statementClosingBalance: null,
      statementPeriodStart: null, statementPeriodEnd: null,
      importDurationMs: 1, source: 'reimport',
    });

    fireEvent.press(screen.getByText('View in Ledger'));

    expect(mockNavigate).toHaveBeenCalledWith('Transactions', {
      filters: expect.objectContaining({
        accountId: undefined, dateFrom: undefined, dateTo: undefined, label: 'This import',
      }),
    });
  });
});

describe('ImportScreen — upload completion dwell', () => {
  beforeEach(() => {
    mockRouteParams = undefined;
    mockNavigate.mockClear();
    api.accounts.list.mockReset().mockResolvedValue([]);
    api.categories.list.mockReset().mockResolvedValue([]);
    api.import.listSessions.mockReset().mockResolvedValue([]);
    api.import.stageCsv.mockReset().mockResolvedValue({
      sessionId: 'session-1',
      multiAccount: false,
      sections: null,
      staging: { rows: [], totalParsed: 0, flaggedDuplicates: 0, detectedAccount: detected, unparseableRows: [] },
    } as never);
    jest.mocked(DocumentPicker.getDocumentAsync).mockReset().mockResolvedValue({
      canceled: false,
      assets: [{ uri: 'file:///statement.csv', name: 'statement.csv' } as never],
    } as never);
  });

  // The web app's Import.tsx has the identical UPLOAD_COMPLETE_DWELL_MS pause and the identical
  // celebrateThenAdvance mechanism; this locks in that this screen's copy of it actually holds the
  // step on 'upload' (rendering the Completed checkmark) rather than jumping the instant stageCsv
  // resolves.
  it('flashes a Completed checkmark before advancing to the review step', async () => {
    render(tree());

    fireEvent.press(await screen.findByText('Choose a file'));
    await act(async () => {});

    expect(await screen.findByTestId('upload-completed')).toBeTruthy();
    expect(screen.queryByText('Choose a file')).toBeNull();
    // Bug fix: "Cancel upload" used to stay on screen through the whole dwell -- uploadProgress
    // (what its old visibility check read) isn't reset to null until the dwell timer fires, so it
    // outlived the request it was meant to cancel. Pressing it did nothing by then (the abort
    // controller is already null), which is a dead button sitting next to a success checkmark.
    expect(screen.queryByText('Cancel upload')).toBeNull();

    // ...and then it actually does move on to the review step, on its own, with no further
    // interaction. A longer timeout than the default 1000ms: UPLOAD_COMPLETE_DWELL_MS alone is
    // 900ms, real (not faked) timers here, same as every other test in this file.
    await waitFor(() => expect(screen.queryByTestId('upload-completed')).toBeNull(), { timeout: 3000 });
    expect(await screen.findByText(/^Import \d+ transaction/)).toBeTruthy();
  });
});

/**
 * A single PDF can describe more than one account (an HSBC-style composite statement bundling a
 * savings account and a credit-card account in one file). This exercises the whole path: a
 * staging response with `multiAccount: true` populates one SectionState per detected account
 * (previously discarded with "web app for now" -- see the ImportScreen.tsx history for that
 * removed branch), each section reviews independently, and "Confirm all N accounts" posts every
 * section together via confirmMulti.
 */
describe('ImportScreen — multi-account (composite) PDF import', () => {
  const OTHER_BANK = {
    id: 'OTHER', officialName: null, shortName: 'Other', colorHex: '#666666', initials: '?',
    logoPath: '', category: null, websiteUrl: null, ifscPrefix: null, supportedAccountTypes: [],
  };

  function multiDetected(over: Partial<DetectedAccountInfo> = {}): DetectedAccountInfo {
    return {
      suggestedName: 'Statement', suggestedAccountType: 'SAVINGS', openingBalance: null,
      closingBalance: null, statementPeriodStart: '2026-01-01', statementPeriodEnd: '2026-01-31',
      accountNumberMasked: null, creditLimit: null, totalAmountDue: 1500, paymentDueDate: '2026-02-05',
      accountHolderName: null, branchName: null, ifscCode: null, bank: OTHER_BANK,
      detectedProduct: 'SAVINGS', productConfidence: 0.9, productNeedsReview: false, productEvidence: [],
      productIdentityHash: null, principalAmount: null, interestRate: null, maturityDate: null,
      maturityAmount: null, installmentAmount: null, installmentsPaid: null, installmentsTotal: null,
      ...over,
    } as DetectedAccountInfo;
  }

  function duplicateStagedRow(description: string): StagedRow {
    return {
      ...stagedRow(description),
      likelyDuplicate: true,
      duplicateMatch: {
        existingTransactionId: 'txn-1', existingAccountId: null, existingDate: '2026-01-10',
        existingDescription: description, existingAmount: 45, existingType: 'EXPENSE',
        existingImportedAt: '2026-01-01T00:00:00Z', matchCount: 1, confidence: 'EXACT',
        reason: 'Same date and amount',
      },
    };
  }

  beforeEach(() => {
    mockRouteParams = undefined;
    mockNavigate.mockClear();
    api.accounts.list.mockReset().mockResolvedValue([]);
    api.categories.list.mockReset().mockResolvedValue([]);
    api.import.listSessions.mockReset().mockResolvedValue([]);
    api.import.stagePdf.mockReset();
    api.import.confirmMulti.mockReset();
    jest.mocked(DocumentPicker.getDocumentAsync).mockReset().mockResolvedValue({
      canceled: false,
      assets: [{ uri: 'file:///statement.pdf', name: 'statement.pdf' } as never],
    } as never);
  });

  async function uploadMultiAccountPdf(accountCount = 2) {
    render(tree());
    fireEvent.press(await screen.findByText('Choose a file'));
    fireEvent.press(await screen.findByText('Upload statement'));
    await settle();
    // Same dwell as the single-account path -- real timers, generous timeout (see the dwell
    // describe block above for why).
    await waitFor(
      () =>
        expect(
          screen.getByText(`This statement covers ${accountCount} account${accountCount === 1 ? '' : 's'}`)
        ).toBeTruthy(),
      { timeout: 3000 }
    );
  }

  it('renders one review card per detected account instead of refusing the whole import', async () => {
    api.import.stagePdf.mockResolvedValue({
      sessionId: 'session-multi',
      multiAccount: true,
      staging: null,
      sections: [
        { detectedAccount: multiDetected({ suggestedName: 'HDFC Savings' }), rows: [stagedRow('savings row')], totalParsed: 1, flaggedDuplicates: 0, unparseableRows: [] },
        { detectedAccount: multiDetected({ suggestedName: 'HDFC Credit Card' }), rows: [stagedRow('credit row')], totalParsed: 1, flaggedDuplicates: 0, unparseableRows: [] },
      ],
    } as never);

    await uploadMultiAccountPdf();

    expect(screen.getByText('Account 1 of 2')).toBeTruthy();
    expect(screen.getByText('Account 2 of 2')).toBeTruthy();
    expect(screen.getByText('HDFC Savings')).toBeTruthy();
    expect(screen.getByText('HDFC Credit Card')).toBeTruthy();
    expect(screen.getByText('savings row')).toBeTruthy();
    expect(screen.getByText('credit row')).toBeTruthy();
  });

  it('blocks "Confirm all" while any section has an unanswered duplicate, and says which', async () => {
    api.import.stagePdf.mockResolvedValue({
      sessionId: 'session-multi',
      multiAccount: true,
      staging: null,
      sections: [
        { detectedAccount: multiDetected({}), rows: [stagedRow('clean row')], totalParsed: 1, flaggedDuplicates: 0, unparseableRows: [] },
        { detectedAccount: multiDetected({}), rows: [duplicateStagedRow('dup row')], totalParsed: 1, flaggedDuplicates: 1, unparseableRows: [] },
      ],
    } as never);

    await uploadMultiAccountPdf();

    // Names the blocked section specifically -- "clean row" lives in Account 1, the duplicate in
    // Account 2, and only the second should be named.
    expect(
      screen.getByText(/1 possible duplicate still needs a decision, in Account 2 of 2\./)
    ).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Confirm all 2 accounts' }).props.accessibilityState.disabled
    ).toBe(true);

    // Answer the one question the second section raised.
    fireEvent.press(screen.getByText(/^Import anyway/));

    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Confirm all 2 accounts' }).props.accessibilityState.disabled
      ).toBe(false)
    );
  });

  it('confirms every section together, echoing the period and credit-card due fields the single-account path already sends', async () => {
    api.import.stagePdf.mockResolvedValue({
      sessionId: 'session-multi',
      multiAccount: true,
      staging: null,
      sections: [
        { detectedAccount: multiDetected({ suggestedName: 'HDFC Savings', totalAmountDue: null, paymentDueDate: null }), rows: [stagedRow('savings row')], totalParsed: 1, flaggedDuplicates: 0, unparseableRows: [] },
        { detectedAccount: multiDetected({ suggestedName: 'HDFC Credit Card', totalAmountDue: 4200, paymentDueDate: '2026-02-10' }), rows: [stagedRow('credit row')], totalParsed: 1, flaggedDuplicates: 0, unparseableRows: [] },
      ],
    } as never);
    api.import.confirmMulti.mockResolvedValue({
      perAccount: [
        { imported: 1, skipped: 0, duplicatesDetected: 0, transfersIdentified: 0, newMerchantsLearned: 0, accountsCreated: ['HDFC Savings'], productsCreated: {}, categoriesAssigned: {}, warnings: [], account: { id: 'acc-1', name: 'HDFC Savings' }, totalCredits: 0, totalDebits: 45, statementOpeningBalance: null, statementClosingBalance: null, statementPeriodStart: '2026-01-01', statementPeriodEnd: '2026-01-31', importDurationMs: 1, source: 'pdf' },
        { imported: 1, skipped: 0, duplicatesDetected: 0, transfersIdentified: 0, newMerchantsLearned: 0, accountsCreated: ['HDFC Credit Card'], productsCreated: {}, categoriesAssigned: {}, warnings: [], account: { id: 'acc-2', name: 'HDFC Credit Card' }, totalCredits: 0, totalDebits: 45, statementOpeningBalance: null, statementClosingBalance: null, statementPeriodStart: '2026-01-01', statementPeriodEnd: '2026-01-31', importDurationMs: 1, source: 'pdf' },
      ],
    } as never);

    await uploadMultiAccountPdf();
    fireEvent.press(screen.getByRole('button', { name: 'Confirm all 2 accounts' }));
    await settle();

    expect(api.import.confirmMulti).toHaveBeenCalledTimes(1);
    const [payload] = api.import.confirmMulti.mock.calls[0];
    expect(payload.sessionId).toBe('session-multi');
    expect(payload.sections).toHaveLength(2);
    // Bug fix under test: the multi-account confirm payload used to omit these four fields
    // entirely (see SectionConfirmPayload's own comment) -- a composite statement's Free-tier
    // 31-day period cap could never fire, and a credit-card section's due bill/date was dropped
    // even though the review card already showed it.
    expect(payload.sections[0]).toMatchObject({
      statementPeriodStart: '2026-01-01', statementPeriodEnd: '2026-01-31',
      totalAmountDue: null, paymentDueDate: null,
    });
    expect(payload.sections[1]).toMatchObject({
      statementPeriodStart: '2026-01-01', statementPeriodEnd: '2026-01-31',
      totalAmountDue: 4200, paymentDueDate: '2026-02-10',
    });

    expect(await screen.findByText('Import complete — 2 accounts')).toBeTruthy();
    expect(screen.getByText('HDFC Savings')).toBeTruthy();
    expect(screen.getByText('HDFC Credit Card')).toBeTruthy();
  });

  /**
   * Bug fix, caught in self-review before this ever shipped: updateSection's callers used to
   * compute their patch from the section captured in their own render closure (e.g.
   * `{ accountForm: { ...section.accountForm, ...patch } }`) rather than from a functional updater
   * reading the true latest state. Two edits to the SAME section landing in one React batch --
   * exactly what fireEvent calls inside one `act()` produce -- both started from the same stale
   * snapshot, and the second silently discarded the first's change. Same failure class as the
   * Gmail review screen's busyId bug elsewhere in this app: a second concurrent change to shared
   * state overwriting the first because neither read the other's write.
   */
  it('keeps both edits when the account name and account type change in the same batch', async () => {
    api.import.stagePdf.mockResolvedValue({
      sessionId: 'session-multi',
      multiAccount: true,
      staging: null,
      sections: [
        { detectedAccount: multiDetected({ suggestedName: 'Original Name' }), rows: [stagedRow('row')], totalParsed: 1, flaggedDuplicates: 0, unparseableRows: [] },
      ],
    } as never);

    await uploadMultiAccountPdf(1);

    const nameInput = screen.getByLabelText('Account name');
    await act(async () => {
      fireEvent.changeText(nameInput, 'Renamed Account');
      fireEvent.press(screen.getByText('Credit Card'));
    });

    expect(screen.getByDisplayValue('Renamed Account')).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Credit Card' }).props.accessibilityState.selected
    ).toBe(true);
  });

  it('shows an error and stays on the review step when confirmMulti fails, and allows a retry', async () => {
    api.import.stagePdf.mockResolvedValue({
      sessionId: 'session-multi',
      multiAccount: true,
      staging: null,
      sections: [
        { detectedAccount: multiDetected({}), rows: [stagedRow('row')], totalParsed: 1, flaggedDuplicates: 0, unparseableRows: [] },
      ],
    } as never);
    api.import.confirmMulti
      .mockRejectedValueOnce(new Error('network down'))
      .mockResolvedValueOnce({
        perAccount: [{ imported: 1, skipped: 0, duplicatesDetected: 0, transfersIdentified: 0, newMerchantsLearned: 0, accountsCreated: [], productsCreated: {}, categoriesAssigned: {}, warnings: [], account: null, totalCredits: 0, totalDebits: 45, statementOpeningBalance: null, statementClosingBalance: null, statementPeriodStart: null, statementPeriodEnd: null, importDurationMs: 1, source: 'pdf' }],
      } as never);

    await uploadMultiAccountPdf(1);
    fireEvent.press(screen.getByRole('button', { name: 'Confirm all 1 account' }));
    await settle();

    expect(await screen.findByText(/could not complete the import/i)).toBeTruthy();
    // Still on the review step, not bounced anywhere -- the sections are exactly as reviewed.
    expect(screen.getByText('This statement covers 1 account')).toBeTruthy();

    // A retry with the same reviewed state succeeds.
    fireEvent.press(screen.getByRole('button', { name: 'Confirm all 1 account' }));
    await settle();

    expect(api.import.confirmMulti).toHaveBeenCalledTimes(2);
    expect(await screen.findByText('Import complete — 1 account')).toBeTruthy();
  });
});
