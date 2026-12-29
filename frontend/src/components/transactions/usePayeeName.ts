import { useQuery } from '@tanstack/react-query';
import { useLocation } from 'react-router-dom';
import { peopleApi } from '../../api/endpoints';
import type { LedgerView } from '../../lib/ledgerAddress';
import type { SeeAllState } from '../../lib/payeePattern';

/** Whose payments these are, when they are one payee's or one person's. `name` is missing when the link that led
 *  here carried none (a reload in another tab, a pasted link): an address never holds a name. */
export function usePayeeName(view: LedgerView): { title: string; name?: string } | null {
  const state = useLocation().state as Partial<SeeAllState> | null;
  const id = view.payeeOf ?? view.personOf;
  const linked = typeof state?.payee === 'string' ? state.payee.trim() : '';
  // The link's name can be from before a rename, or one taken back since, so this asks what the person is called
  // now. Until that answers, or when it fails (a payee that is not one person), the link's name stands.
  const { data: person } = useQuery({
    queryKey: ['people', 'of-payment', id], queryFn: () => peopleApi.personOf(id ?? ''), enabled: !!id && !!linked, staleTime: 0, retry: false,
  });
  if (!id) return null;
  if (!linked) return { title: view.personOf ? "One person's payments" : "One payee's payments" };
  const name = person?.label || linked;
  return { title: `Payments ${view.personOf ? 'with' : state?.incoming ? 'from' : 'to'} ${name}`, name };
}
