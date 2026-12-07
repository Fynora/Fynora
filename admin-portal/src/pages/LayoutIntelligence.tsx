import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { RefreshCw, AlertTriangle, Columns3, ScrollText, Scale, Flag, Layers } from 'lucide-react';
import { AdminLayout } from '../components/AdminLayout';
import { RequirePermission } from '../components/ProtectedRoute';
import { useAdminAuth } from '../context/AdminAuthContext';
import { adminLayoutsApi, adminLayoutRegistryApi } from '../api/endpoints';
import { ReviewQueuePanel, ProfilesPanel } from './LayoutRegistryPanels';
import type { LayoutSummary, LayoutEvidenceReport, UnknownHeaderSummary } from '../types';
import { withSep } from '../lib/withSep';
import { scrollIntoViewOnce } from '../lib/scrollIntoViewOnce';
import { importDuration as duration } from '../lib/importDuration';
import { LayoutImportHistory } from './LayoutImportHistory';

/**
 * Layout Intelligence — the read side of the layout fingerprint every import has recorded since
 * V39 (docs/engineering/layout-intelligence-proposal.md).
 *
 * <h2>Why this page exists</h2>
 * The backend for this shipped complete — aggregation, drift detection, unknown-header rollups and
 * an evidence report — and no client ever called it. The proposal was written because the
 * fingerprint column was write-only; the service that fixed that then became a service nothing
 * called, one layer up. This is the reader.
 *
 * <h2>What it is for</h2>
 * The proposal gates structural learning ("teach the parser to reuse layouts") on three
 * preconditions, and the third is <em>evidence that recurring layouts would benefit from reuse</em>.
 * That evidence is computed by `LayoutIntelligenceService.evidenceReport()` and, until now, could
 * not be read by anyone. The Evidence panel below is therefore not a nice-to-have summary — it is
 * the instrument that decides whether the next phase of import work happens at all.
 *
 * <h2>What it deliberately does not do</h2>
 * No thresholds, no scoring, no "healthy/unhealthy" badges, no recommended actions. `Confidence` as
 * a live metric does not exist yet and is gated behind Phase 3 of the principles doc. A drift row
 * here says "this changed", never "this is wrong" — because a layout legitimately varies between
 * statements, and calling that a fault would train an operator to ignore the signal.
 */

/**
 * Renders a nullable average without inventing a value.
 *
 * `?? 0` here would be the whole failure this page guards against: the backend omits a figure when
 * there is not enough data to compute it, and a UI that renders that omission as "0.0" closes a
 * question with a number nobody earned. `EvidenceReport`'s own doc comment says so explicitly.
 */
function average(value: number | null): string {
  if (value === null || value === undefined) return 'Not measured';
  return value.toFixed(2);
}

function shortDate(iso: string): string {
  return withSep(new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }));
}

/**
 * The panel this page was built for.
 *
 * Leads with the verdict in words rather than the table, because the conclusion this report most
 * often licenses is "no evidence for reuse" — and a bare table of near-identical numbers invites
 * whoever reads it to supply a more encouraging conclusion than the data supports.
 */
function EvidencePanel({ report }: { report: LayoutEvidenceReport }) {
  const rows: Array<{ label: string; first: string; recurring: string }> = [
    {
      label: 'Median import duration',
      first: duration(report.medianDurationFirstEncounter),
      recurring: duration(report.medianDurationRecurring),
    },
    {
      label: 'Avg. unknown headers',
      first: average(report.avgUnknownHeadersFirstEncounter),
      recurring: average(report.avgUnknownHeadersRecurring),
    },
    {
      label: 'Avg. skipped rows',
      first: average(report.avgSkippedRowsFirstEncounter),
      recurring: average(report.avgSkippedRowsRecurring),
    },
  ];

  return (
    <section className="bg-card border border-border rounded-xl2 p-5 mb-6">
      <div className="flex items-center gap-2 mb-1">
        <Scale size={16} className="text-primary" />
        <h2 className="font-semibold text-ink">Is layout reuse worth building?</h2>
      </div>
      <p className="text-xs text-muted mb-4">
        First encounters of a layout versus every later import of the same layout. If recurrence
        brought no benefit, the two columns look the same — which is a conclusive result, not a
        missing one.
      </p>

      <p className="text-sm text-ink bg-bg border border-border rounded-lg p-3 mb-4">{report.verdict}</p>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-4 text-sm">
        <div><p className="text-muted text-xs">Imports analysed</p><p className="font-semibold text-ink">{report.totalImportsAnalysed}</p></div>
        <div><p className="text-muted text-xs">Distinct layouts</p><p className="font-semibold text-ink">{report.distinctLayouts}</p></div>
        <div><p className="text-muted text-xs">Recurring layouts</p><p className="font-semibold text-ink">{report.recurringLayouts}</p></div>
        <div><p className="text-muted text-xs">Imports on those</p><p className="font-semibold text-ink">{report.importsOnRecurringLayouts}</p></div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-[10px] uppercase text-muted border-b border-border">
              <th className="py-2 pr-3">Measure</th>
              <th className="py-2 pr-3">First encounter</th>
              <th className="py-2">Recurrence</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.label} className="border-b border-border last:border-0">
                <td className="py-2 pr-3 text-muted">{r.label}</td>
                <td className="py-2 pr-3 text-ink">{r.first}</td>
                <td className="py-2 text-ink">{r.recurring}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function LayoutRow({ layout, focused = false, onOpen }: {
  layout: LayoutSummary;
  focused?: boolean;
  onOpen: (fingerprint: string) => void;
}) {
  const recurring = layout.usageCount > 1;
  return (
    <tr
      ref={focused ? scrollIntoViewOnce : undefined}
      aria-current={focused ? 'true' : undefined}
      className={`border-b border-border last:border-0 align-top ${focused ? 'bg-bg' : ''}`}
    >
      {/* The marked row: the page's selected-row background, which keeps text contrast, and a bar. */}
      <td className={`py-2 pr-3 font-mono text-xs whitespace-nowrap ${
        focused ? 'border-l-4 border-l-primary pl-2' : ''}`}>
        <button
          type="button"
          onClick={() => onOpen(layout.fingerprint)}
          aria-label={`Import history of ${layout.fingerprint}`}
          className="text-primary hover:underline font-mono"
        >
          {layout.fingerprint}
        </button>
      </td>
      <td className="py-2 pr-3 text-muted">{layout.sourceFormat}</td>
      <td className="py-2 pr-3 text-ink">{layout.columns}</td>
      <td className="py-2 pr-3 text-ink">
        {layout.usageCount}
        {/* A layout seen once teaches nothing about stability. Saying so beats presenting a single
            observation as a trend, which is what an unqualified count invites. */}
        {!recurring && <span className="text-muted text-xs"> (seen once)</span>}
      </td>
      <td className="py-2 pr-3 text-muted whitespace-nowrap">{duration(layout.medianDurationMs)}</td>
      <td className="py-2 pr-3">
        {layout.unstableCapabilities.length === 0 ? (
          <span className="text-muted text-xs">—</span>
        ) : (
          <span className="text-xs text-warning">{layout.unstableCapabilities.join(', ')}</span>
        )}
      </td>
      <td className="py-2 text-muted text-xs whitespace-nowrap">{shortDate(layout.lastSeen)}</td>
    </tr>
  );
}

function UnknownHeaderRow({ header }: { header: UnknownHeaderSummary }) {
  // layoutCount > 1 is the signal worth acting on: a header appearing across several DISTINCT
  // layouts is a gap in TransactionNormalizer's hint lists rather than one bank's quirk.
  const spansLayouts = header.layoutCount > 1;
  return (
    <tr className="border-b border-border last:border-0">
      <td className="py-2 pr-3 font-mono text-xs text-ink">{header.header}</td>
      <td className="py-2 pr-3 text-ink">{header.importCount}</td>
      <td className="py-2 pr-3">
        <span className={spansLayouts ? 'text-warning font-medium' : 'text-ink'}>{header.layoutCount}</span>
      </td>
      <td className="py-2 text-muted text-xs">
        {spansLayouts ? 'Spans layouts — likely a hint-list gap' : 'Single layout'}
      </td>
    </tr>
  );
}

type LayoutTab = 'review' | 'layouts' | 'drifting' | 'headers' | 'profiles';

/** The tab a link asks for (?tab=), where this admin can see it. A named layout opens on the
 *  queue first; a curator without diagnostics sees only the queue and profiles. */
function initialTab(requested: string | null, focusFingerprint: string | null, canDiagnose: boolean): LayoutTab {
  if (requested === 'review' || requested === 'profiles') return requested;
  if (focusFingerprint !== null || !canDiagnose) return 'review';
  if (requested === 'drifting' || requested === 'headers') return requested;
  return 'layouts';
}

export default function LayoutIntelligence() {
  // Opens on All layouts; ?tab= opens another tab. ?layout=<fingerprint> (the layout review
  // alert email's link, and every page that names a layout) opens on that layout: its review-queue
  // row while it is flagged, else its row in All layouts.
  const [searchParams] = useSearchParams();
  const focusFingerprint = searchParams.get('layout')?.trim() || null;
  // Two ways in: PLATFORM_DIAGNOSTICS_VIEW sees the whole page; LAYOUT_REGISTRY_MANAGE alone (a
  // layout curator) sees only the review queue and profiles, whose endpoints it can read -- the
  // diagnostics reports would only answer it with 403s.
  const { hasPermission } = useAdminAuth();
  const canDiagnose = hasPermission('PLATFORM_DIAGNOSTICS_VIEW');
  const canCurate = hasPermission('LAYOUT_REGISTRY_MANAGE');
  const [tab, setTab] = useState<LayoutTab>(() => initialTab(searchParams.get('tab'), focusFingerprint, canDiagnose));
  // The layout whose import history is open, from a fingerprint in All layouts or Drifting.
  const [historyOf, setHistoryOf] = useState<string | null>(null);
  // Drives the count on the Needs review tab; the panel itself reads the same cached query.
  const reviewQ = useQuery({
    queryKey: ['layout-review-queue'], queryFn: adminLayoutRegistryApi.reviewQueue, enabled: canDiagnose || canCurate,
  });
  const focusInQueue = focusFingerprint !== null
    && (reviewQ.data ?? []).some((entry) => entry.fingerprint === focusFingerprint);
  // A named layout that is not flagged (resolved since, or an acknowledged one that came back) is
  // shown in All layouts instead. Decided once, when the queue first answers, so the admin's own
  // tab choice afterwards is not overridden by a refetch.
  const focusPlaced = useRef(false);
  useEffect(() => {
    if (focusFingerprint === null || focusPlaced.current || !reviewQ.data) return;
    focusPlaced.current = true;
    if (!focusInQueue && canDiagnose) setTab('layouts');
  }, [focusFingerprint, focusInQueue, reviewQ.data, canDiagnose]);

  // Independent queries, so one failing report degrades to one empty section instead of blanking
  // the page -- same reasoning the dashboards already use.
  const evidenceQ = useQuery({ queryKey: ['layout-evidence'], queryFn: () => adminLayoutsApi.evidence(), enabled: canDiagnose });
  const overviewQ = useQuery({ queryKey: ['layout-overview'], queryFn: () => adminLayoutsApi.overview(), enabled: canDiagnose });
  const driftingQ = useQuery({ queryKey: ['layout-drifting'], queryFn: () => adminLayoutsApi.drifting(), enabled: canDiagnose });
  const headersQ = useQuery({
    queryKey: ['layout-unknown-headers'], queryFn: () => adminLayoutsApi.unknownHeaders(), enabled: canDiagnose,
  });

  const refetchAll = () => {
    if (canDiagnose) {
      void evidenceQ.refetch();
      void overviewQ.refetch();
      void driftingQ.refetch();
      void headersQ.refetch();
    }
    void reviewQ.refetch();
  };

  const layouts = tab === 'drifting' ? (driftingQ.data ?? []) : (overviewQ.data ?? []);
  const listQ = tab === 'drifting' ? driftingQ : overviewQ;
  // What to say about a named layout that has no row to mark. Silent while the lists load.
  const focusNote = focusFingerprint === null || focusInQueue || !reviewQ.data ? null
    : !canDiagnose ? `Layout ${focusFingerprint} isn't in the review queue now. It may have been resolved.`
    : !overviewQ.data ? null
    : !overviewQ.data.some((l) => l.fingerprint === focusFingerprint)
      // Not "no such layout": a layout seen only on an admin's Layout Studio upload, or on a file
      // with no column headers, is never registered, yet its fingerprint is real and links here.
      ? `Layout ${focusFingerprint} isn't in the review queue or in All layouts. A layout seen only on `
        + 'an admin test upload, or on a file with no column headers, isn\'t listed here.'
      : tab === 'layouts' ? `Layout ${focusFingerprint} isn't in the review queue now, so it's marked in All layouts below.`
      : null;

  return (
    <AdminLayout
      title="Layout Intelligence"
      subtitle="What the import engine has learned about the documents it reads. Aggregated by structural fingerprint — no user, account, bank or transaction appears here."
    >
      <RequirePermission permission={canCurate ? 'LAYOUT_REGISTRY_MANAGE' : 'PLATFORM_DIAGNOSTICS_VIEW'}>
        <div className="flex items-center justify-end mb-4">
          <button
            type="button"
            onClick={refetchAll}
            className="flex items-center gap-1.5 text-sm text-primary"
          >
            <RefreshCw size={14} /> Refresh
          </button>
        </div>

        {canDiagnose && evidenceQ.isError && (
          <p className="text-sm text-danger mb-4">Couldn't load the evidence report.</p>
        )}
        {canDiagnose && evidenceQ.data && <EvidencePanel report={evidenceQ.data} />}

        {/* Five tabs are wider than a phone: the row scrolls in its own box instead of widening
            the page. w-max keeps each tab on one line; min-w-full keeps the underline full width. */}
        <div className="overflow-x-auto mb-3">
          <div className="flex gap-1 border-b border-border w-max min-w-full">
            {([
              ['review', `Needs review${reviewQ.data ? ` (${reviewQ.data.length})` : ''}`, Flag, true],
              ['layouts', 'All layouts', Columns3, canDiagnose],
              ['drifting', 'Drifting', AlertTriangle, canDiagnose],
              ['headers', 'Unknown headers', ScrollText, canDiagnose],
              ['profiles', 'Profiles', Layers, true],
            ] as const).filter(([, , , visible]) => visible).map(([key, label, Icon]) => (
              <button
                key={key}
                type="button"
                onClick={() => setTab(key)}
                className={`flex items-center gap-1.5 px-3 py-2 text-sm border-b-2 -mb-px ${
                  tab === key ? 'border-primary text-primary font-medium' : 'border-transparent text-muted'
                }`}
              >
                <Icon size={14} /> {label}
              </button>
            ))}
          </div>
        </div>

        {tab === 'drifting' && (
          <p className="text-xs text-muted mb-3">
            Layouts whose most recent import differs structurally from the pattern before it. This
            says something changed — not that it is wrong. A statement can legitimately vary between
            months. Open a fingerprint to see each import and what changed.
          </p>
        )}

        {focusNote && <p role="status" className="text-sm text-muted mb-3">{focusNote}</p>}

        {tab === 'review' && <ReviewQueuePanel focusFingerprint={focusFingerprint} />}
        {tab === 'profiles' && <ProfilesPanel />}

        {tab !== 'review' && tab !== 'profiles' && (
        <div className="bg-card border border-border rounded-xl2 overflow-x-auto">
          {tab === 'headers' ? (
            headersQ.isLoading ? (
              <p className="p-4 text-sm text-muted">Loading…</p>
            ) : (headersQ.data ?? []).length === 0 ? (
              <p className="p-4 text-sm text-muted italic">
                No unrecognised headers. Every column the engine has seen matched a hint list.
              </p>
            ) : (
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-[10px] uppercase text-muted border-b border-border">
                    <th className="p-3">Header</th>
                    <th className="p-3">Imports</th>
                    <th className="p-3">Layouts</th>
                    <th className="p-3">Signal</th>
                  </tr>
                </thead>
                <tbody>
                  {(headersQ.data ?? []).map((h) => <UnknownHeaderRow key={h.header} header={h} />)}
                </tbody>
              </table>
            )
          ) : listQ.isLoading ? (
            <p className="p-4 text-sm text-muted">Loading…</p>
          ) : layouts.length === 0 ? (
            <p className="p-4 text-sm text-muted italic">
              {tab === 'drifting'
                ? 'No layout has changed structurally between imports.'
                : 'No imports carry a layout fingerprint yet.'}
            </p>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-[10px] uppercase text-muted border-b border-border">
                  <th className="p-3">Fingerprint</th>
                  <th className="p-3">Format</th>
                  <th className="p-3">Cols</th>
                  <th className="p-3">Imports</th>
                  <th className="p-3">Median</th>
                  <th className="p-3">Unstable capabilities</th>
                  <th className="p-3">Last seen</th>
                </tr>
              </thead>
              <tbody>
                {layouts.map((l) => (
                  <LayoutRow key={l.fingerprint} layout={l} focused={l.fingerprint === focusFingerprint}
                    onOpen={setHistoryOf} />
                ))}
              </tbody>
            </table>
          )}
        </div>
        )}
        {canDiagnose && <LayoutImportHistory fingerprint={historyOf} onClose={() => setHistoryOf(null)} />}
      </RequirePermission>
    </AdminLayout>
  );
}
