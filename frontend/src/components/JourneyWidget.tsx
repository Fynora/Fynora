import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Skeleton } from '../design-system';
import { dashboardApi } from '../api/endpoints';
import { SectionCard } from '../pages/dashboard/SectionCard';
import { useDelayedLoading } from '../hooks/useDelayedLoading';
import type { TimelineEvent } from '../types';

// Most recent Landmark event, falling back to the most recent Major event when the user has
// no Landmark event yet -- see the design spec's importance tiers (§4.3): Minor events never
// surface here, only in the full timeline list.
function mostRecentHighlight(events: TimelineEvent[]): TimelineEvent | undefined {
  return events.find((e) => e.importance === 'LANDMARK') ?? events.find((e) => e.importance === 'MAJOR');
}

export function JourneyWidget() {
  // Bug fix: same gap as ChecklistWidget's own fix -- this rendered nothing at all while its
  // query was in flight (not even a skeleton), so it silently popped into existence whenever the
  // fetch took long enough to notice. `momentum` stays ungated here, same as the real content
  // below: it's a supplementary caption, not something the card's own appearance waits on.
  const { data, isLoading } = useQuery({ queryKey: ['timeline'], queryFn: dashboardApi.timeline });
  const { data: momentum } = useQuery({ queryKey: ['timeline', 'momentum'], queryFn: dashboardApi.momentum });
  const highlight = data ? mostRecentHighlight(data) : undefined;
  const showSkeleton = useDelayedLoading(isLoading);

  if (isLoading) {
    return showSkeleton ? (
      <Skeleton.Region label="Loading your journey">
        <SectionCard title="Your journey">
          <Skeleton.Text width="w-48" className="my-4" />
        </SectionCard>
      </Skeleton.Region>
    ) : null;
  }

  if (!highlight) return null;

  return (
    <SectionCard title="Your journey" aside={<Link to="/app/journey" className="dash-link">View your journey</Link>}>
      <p className="pt-3 text-sm font-medium text-ink">{highlight.title}</p>
      {momentum && momentum.activeMonths > 0 && (
        <p className="mt-0.5 text-sm text-muted">
          Active {momentum.activeMonths} of the last {momentum.windowMonths} months
        </p>
      )}
    </SectionCard>
  );
}
