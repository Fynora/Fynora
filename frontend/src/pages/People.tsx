import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { CalendarDays, ChevronRight, Search } from 'lucide-react';
import { peopleApi } from '../api/endpoints';
import { Button, FinoraCard, Skeleton } from '../design-system';
import { filterPeople, peopleSubLine } from '../lib/peopleList';
import { relationshipLabel, shownRelationship } from '../lib/relationships';
import { personPath } from '../components/people/WithPeopleCard';

const TONE = { success: 'text-success', danger: 'text-danger', muted: 'text-muted' } as const;

/** People (2026-12-06 design): everyone the apps treat as a person, searchable, each opening their page. */
export default function People() {
  const peopleQ = useQuery({ queryKey: ['people', 'all'], queryFn: () => peopleApi.all() });
  const [query, setQuery] = useState('');
  const shown = useMemo(() => filterPeople(peopleQ.data ?? [], query), [peopleQ.data, query]);

  return (
    <div className="space-y-6 max-w-2xl">
      <h1 className="text-2xl md:text-3xl font-bold text-ink font-display">People</h1>

      {/* Trips and other events (people spec Part 16). */}
      <Link to="/app/events" className="flex items-center gap-3 rounded-xl border border-border px-4 py-3 hover:bg-black/[0.02]">
        <CalendarDays size={16} className="text-muted" aria-hidden />
        <span className="flex-1 text-sm font-medium text-ink">Events</span>
        <span className="text-xs text-muted">Trips and shared outings</span>
        <ChevronRight size={14} className="text-muted" aria-hidden />
      </Link>

      {peopleQ.isLoading ? (
        <Skeleton.Region label="Loading your people">
          <Skeleton.Block className="h-48 w-full" />
        </Skeleton.Region>
      ) : !peopleQ.data ? (
        <FinoraCard>
          <p className="text-sm text-muted">We couldn&apos;t load your people.</p>
          <Button className="mt-3" size="sm" variant="secondary" onClick={() => void peopleQ.refetch()}>Try again</Button>
        </FinoraCard>
      ) : peopleQ.data.length === 0 ? (
        <FinoraCard>
          <p className="text-sm text-muted">People Fynora finds in your payments show up here after you import a statement.</p>
        </FinoraCard>
      ) : (
        <FinoraCard>
          <label className="flex items-center gap-2 border border-border rounded-lg px-3 py-2 mb-2">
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
          {shown.length === 0 ? (
            <p className="text-sm text-muted py-3">{`No one called '${query.trim()}'.`}</p>
          ) : (
            <ul>
              {shown.map((p) => {
                const tag = shownRelationship(p);
                const line = peopleSubLine(p);
                return (
                  <li key={p.personKey} className="border-b border-dashed last:border-b-0">
                    <Link
                      to={personPath(p.personKey)}
                      state={{ from: 'people' }}
                      className="flex items-center gap-3 py-2.5 hover:bg-black/[0.02]"
                    >
                      <span className="flex-1 min-w-0">
                        <span className="flex items-center gap-2 min-w-0">
                          <span data-testid="person-name" className="truncate text-sm font-medium text-ink">{p.label}</span>
                          {tag && <span className="shrink-0 text-2xs px-1.5 py-0.5 rounded bg-black/[0.05] text-muted">{relationshipLabel(tag)}</span>}
                        </span>
                        {line && <span className={`block text-xs ${TONE[line.tone]}`}>{line.text}</span>}
                      </span>
                      <ChevronRight size={14} className="text-muted" aria-hidden />
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </FinoraCard>
      )}
    </div>
  );
}
