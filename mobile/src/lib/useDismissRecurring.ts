import { useMutation, useQueryClient } from '@tanstack/react-query';
import { recurringApi, type RecurringItem } from '../api/endpoints';
import { hapticError, hapticSuccess } from './haptics';

const KEY = ['recurring'];
const MUTATION = ['dismiss-recurring'];

/**
 * "Not recurring", on the Dashboard and Insights: the payment leaves the list at once, and comes back if that
 * was not saved. Only that one is put back, in its place: another may have been dismissed since.
 */
export function useDismissRecurring() {
  const client = useQueryClient();
  return useMutation({
    mutationKey: MUTATION,
    mutationFn: (merchant: string) => recurringApi.dismiss(merchant),
    onMutate: async (merchant) => {
      await client.cancelQueries({ queryKey: KEY });
      const list = client.getQueryData<RecurringItem[]>(KEY) ?? [];
      const at = list.findIndex((i) => i.merchant === merchant);
      client.setQueryData<RecurringItem[]>(KEY, (items) => items?.filter((i) => i.merchant !== merchant));
      return { item: list[at], at };
    },
    // The row leaving the screen (onMutate) is not the outcome; the server's answer is.
    onSuccess: () => {
      hapticSuccess();
      // "Worth a look" may be asking what this payment is.
      void client.invalidateQueries({ queryKey: ['ai-insights'] });
    },
    onError: (_err, merchant, was) => {
      hapticError();
      if (!was?.item) return;
      client.setQueryData<RecurringItem[]>(KEY, (items) => {
        if (!items || items.some((i) => i.merchant === merchant)) return items;
        return [...items.slice(0, was.at), was.item, ...items.slice(was.at)];
      });
    },
    // A read stopped above is asked for again, once no other dismissal is still being saved.
    onSettled: () => {
      if (client.isMutating({ mutationKey: MUTATION }) === 1) void client.invalidateQueries({ queryKey: KEY });
    },
  });
}
