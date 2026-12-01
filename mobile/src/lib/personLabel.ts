import { useQuery } from '@tanstack/react-query';
import { peopleApi } from '../api/endpoints';

/**
 * What the person page now calls this person, when it read that after `since` (people spec Part 8);
 * undefined otherwise. Never asks the server: it only watches the person page's own data. Screens that
 * stay mounted under the person page (Category review's Quick sort, the Transactions tab's chip) use
 * it to follow a rename made there without loading their own data again.
 */
export function usePersonLabel(personKey: string | undefined, since: number): string | undefined {
  const { data, dataUpdatedAt } = useQuery({
    queryKey: ['people', 'person', personKey ?? ''],
    queryFn: () => peopleApi.person(personKey ?? ''),
    enabled: false,
  });
  return personKey && data && dataUpdatedAt > since ? data.label : undefined;
}
