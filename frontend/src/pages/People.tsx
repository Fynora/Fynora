import { useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { CalendarDays, ChevronRight, Search } from 'lucide-react';
import { peopleApi, type PeopleListItem } from '../api/endpoints';
import { Button, FinoraCard, Skeleton } from '../design-system';
import { rupees } from '../lib/people';
import {
  FILTER_LABELS, filterPeople, initials, matchesFilter, noMatchText, openBalance, peopleCount, peopleDetail, peopleFilters,
  peopleGroup, peopleTotals, splitPeople, type PeopleFilter, type PeopleGroup, type PeopleTotals,
} from '../lib/peopleList';
import { relationshipLabel, shownRelationship } from '../lib/relationships';
import { personPath } from '../components/people/WithPeopleCard';
import { useAskForMoney } from '../components/people/AskForMoney';

/** The initials circle, coloured by the group of the person's tag. Every pair clears 4.5:1. */
const CIRCLE: Record<PeopleGroup, string> = {
  family: 'bg-[#efe9df] text-[#6b4f1d] dark:bg-[#3a3122] dark:text-[#e9d5a8]',
  shared: 'bg-[#e0ecff] text-[#1e3a8a] dark:bg-[#1e2a44] dark:text-[#bfd3ff]',
  service: 'bg-[#e7f2ec] text-[#14532d] dark:bg-[#1f3328] dark:text-[#a7e0bf]',
  other: 'bg-[#eef0f4] text-[#334155] dark:bg-[#2f343f] dark:text-[#d5d9e0]',
};

/**
 * People (2026-12-21 redesign): what is open with whom first. A band with the totals, filters, the
 * people with money open (largest first), then everyone else in the server's order (latest payment first).
 */
export default function People() {
  const peopleQ = useQuery({ queryKey: ['people', 'all'], queryFn: () => peopleApi.all() });
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<PeopleFilter>('all');
  const { ask, prompt: askPrompt } = useAskForMoney();

  const everyone = useMemo(() => peopleQ.data ?? [], [peopleQ.data]);
  const filters = useMemo(() => peopleFilters(everyone), [everyone]);
  // A filter no one is in any more (say, after settling up) falls back to All, and stays there rather
  // than coming back by itself when someone joins it again.
  const active = filters.includes(filter) ? filter : 'all';
  if (peopleQ.data && filter !== active) setFilter('all');
  const { open, rest } = useMemo(
    () => splitPeople(filterPeople(everyone, query).filter((p) => matchesFilter(p, active))),
    [everyone, query, active],
  );

  let body: ReactNode;
  if (peopleQ.isLoading) {
    body = (
      <Skeleton.Region label="Loading your people">
        <Skeleton.Block className="h-24 w-full" />
        <Skeleton.Block className="h-48 w-full mt-4" />
      </Skeleton.Region>
    );
  } else if (!peopleQ.data) {
    body = (
      <FinoraCard>
        <p className="text-sm text-muted">We couldn&apos;t load your people.</p>
        <Button className="mt-3" size="sm" variant="secondary" onClick={() => void peopleQ.refetch()}>Try again</Button>
      </FinoraCard>
    );
  } else if (everyone.length === 0) {
    body = (
      <FinoraCard>
        <p className="text-sm text-muted">People Fynora finds in your payments show up here after you import a statement.</p>
      </FinoraCard>
    );
  } else {
    body = (
      <>
        <TotalsBand totals={peopleTotals(everyone)} />

        <div className="space-y-3">
          <label className="flex items-center gap-2 border border-border bg-card rounded-lg px-3 py-2">
            <Search size={16} className="text-muted" aria-hidden />
            <input
              type="search"
              aria-label="Search by name"
              placeholder="Search by name"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="flex-1 min-w-0 bg-transparent text-sm text-ink outline-none"
            />
          </label>
          {filters.length > 1 && (
            <div role="group" aria-label="Show" className="flex flex-wrap gap-2">
              {filters.map((f) => (
                <button
                  key={f}
                  type="button"
                  aria-pressed={f === active}
                  onClick={() => setFilter(f)}
                  className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                    f === active ? 'bg-primary text-on-primary border-primary' : 'bg-card text-muted border-border hover:text-ink'
                  }`}
                >
                  {FILTER_LABELS[f]}
                </button>
              ))}
            </div>
          )}
        </div>

        {open.length === 0 && rest.length === 0 ? (
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-sm text-muted">{noMatchText(query, active)}</p>
            {active !== 'all' && (
              <Button size="sm" variant="secondary" onClick={() => setFilter('all')}>Show everyone</Button>
            )}
          </div>
        ) : (
          <>
            {open.length > 0 && (
              <Section title="Open balances" order="Largest first">
                {open.map((p) => <PersonRow key={p.personKey} p={p} onAsk={() => ask({ label: p.label, owed: p.owedToUser })} />)}
              </Section>
            )}
            {rest.length > 0 && (
              <Section title={open.length > 0 ? 'Everyone else' : 'Everyone'} order="Latest payment first">
                {rest.map((p) => <PersonRow key={p.personKey} p={p} />)}
              </Section>
            )}
          </>
        )}
        {askPrompt}
      </>
    );
  }

  return (
    <div className="space-y-5 max-w-3xl">
      <div className="flex items-center gap-3">
        <h1 className="flex-1 text-2xl md:text-3xl font-bold text-ink font-display">People</h1>
        {/* Trips and other events (people spec Part 16). */}
        <Link
          to="/app/events"
          aria-label="Events, trips and shared outings"
          className="flex items-center gap-2 rounded-lg border border-border bg-card px-3 py-2 text-sm font-medium text-ink hover:bg-bg"
        >
          <CalendarDays size={16} className="text-muted" aria-hidden />
          Events
          <span className="hidden sm:inline text-xs font-normal text-muted">Trips and outings</span>
        </Link>
      </div>
      {body}
    </div>
  );
}

/** The dark band at the top, on the money flow hero's colours (index.css `.flow-hero`). */
function TotalsBand({ totals: t }: { totals: PeopleTotals }) {
  const groups = [t.family > 0 ? `${t.family} family` : null, t.service > 0 ? `${t.service} service` : null].filter(Boolean).join(' · ');
  const owed = rupees(t.owedToYou);
  const owe = rupees(t.youOwe);
  // From ₹10,00,000 two figures no longer fit side by side on a phone: they stack instead.
  const stack = Math.max(owed.length, owe.length) > LONG_FIGURE;
  return (
    <section aria-label="Totals" className="flow-hero people-hero">
      {/* Two figures side by side on a phone, the people count under them; three across from 640px. */}
      <dl className={`grid sm:grid-cols-3 ${stack ? 'people-stack grid-cols-1' : 'grid-cols-2'}`}>
        <Figure label="Owed to you" value={owed} tone={t.owedToYou > 0 ? 'in' : 'plain'} note={peopleCount(t.owedToYouPeople)} />
        <Figure label="You owe" value={owe} tone={t.youOwe > 0 ? 'out' : 'plain'} note={peopleCount(t.youOwePeople)} />
        <Figure label="People" value={String(t.everyone)} tone="plain" note={groups || null} />
      </dl>
    </section>
  );
}

const FIGURE_TONE = { in: 'text-[#8ED3AE]', out: 'text-[#f87171]', plain: 'text-[#F4F1EC]' } as const;
/** Characters a band figure holds at full size ("₹9,99,999" is 9); longer ones step down a size. */
const LONG_FIGURE = 9;

function Figure({ label, value, tone, note }: { label: string; value: string; tone: keyof typeof FIGURE_TONE; note: string | null }) {
  return (
    <div className="people-figure">
      <dt className="text-xs text-[#B5B2A9]">{label}</dt>
      <dd className={`mt-1 font-display font-extrabold tabular-nums break-all ${value.length > LONG_FIGURE ? 'text-xl' : 'text-2xl'} ${FIGURE_TONE[tone]}`}>
        {value}
      </dd>
      {note && <dd className="text-xs text-[#B5B2A9] mt-0.5">{note}</dd>}
    </div>
  );
}

function Section({ title, order, children }: { title: string; order: string; children: ReactNode }) {
  return (
    <section aria-label={title}>
      <div className="flex items-baseline justify-between mb-2 px-1">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-muted">{title}</h2>
        <span className="text-xs text-muted">{order}</span>
      </div>
      <FinoraCard padding="none" className="px-4">
        <ul>{children}</ul>
      </FinoraCard>
    </section>
  );
}

function PersonRow({ p, onAsk }: { p: PeopleListItem; onAsk?: () => void }) {
  const tag = shownRelationship(p);
  const detail = peopleDetail(p);
  const balance = openBalance(p);
  return (
    <li className="flex items-center gap-3 border-b border-dashed border-border last:border-b-0">
      <Link
        to={personPath(p.personKey)}
        state={{ from: 'people' }}
        className="flex flex-1 min-w-0 items-center gap-3 py-3 hover:bg-black/[0.02]"
      >
        <span aria-hidden className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-bold ${CIRCLE[peopleGroup(p)]}`}>
          {initials(p.label)}
        </span>
        <span className="flex-1 min-w-0">
          <span className="flex items-center gap-2 min-w-0">
            <span data-testid="person-name" className="truncate text-sm font-semibold text-ink">{p.label}</span>
            {tag && <span className="shrink-0 text-2xs px-1.5 py-0.5 rounded bg-black/[0.05] dark:bg-white/[0.08] text-muted">{relationshipLabel(tag)}</span>}
          </span>
          {detail && <span className="block truncate text-xs text-muted mt-0.5">{detail}</span>}
        </span>
        {balance && (
          <span className="shrink-0 text-right">
            <span className={`block font-display font-extrabold text-base tabular-nums ${balance.tone === 'success' ? 'text-success' : 'text-danger'}`}>
              {rupees(balance.amount)}
            </span>
            <span className="block text-2xs text-muted">{balance.text.toLowerCase()}</span>
          </span>
        )}
        {!balance && <ChevronRight size={14} className="text-muted" aria-hidden />}
      </Link>
      {balance && (
        // On a phone-width screen the row itself opens the person page, where Ask and settling live.
        <span className="shrink-0 w-16 hidden sm:flex justify-end">
          {balance.tone === 'success' && onAsk ? (
            <Button size="sm" variant="secondary" onClick={onAsk} aria-label={`Ask ${p.label} for ${rupees(balance.amount)}`}>Ask</Button>
          ) : (
            <Link
              to={personPath(p.personKey)}
              state={{ from: 'people' }}
              aria-label={`Settle up with ${p.label}`}
              className="inline-flex items-center rounded-lg border border-border px-3 py-1.5 text-xs font-semibold text-ink hover:bg-bg"
            >
              Settle
            </Link>
          )}
        </span>
      )}
    </li>
  );
}
