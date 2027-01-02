import { Pressable, Text } from 'react-native';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ToastProvider } from '../context/ToastContext';
import { AppAlert } from '../lib/appAlert';
import { usePaymentWindows } from '../screens/transactions/usePaymentWindows';
import type { CategoryOption } from '../api/endpoints';
import type { Transaction } from '../types';
import { someTotals, theAccounts } from './ledgerData';

/** The payment's sheet as the Transactions screen has it: real windows over a made-up list. */

export const theCategories: CategoryOption[] = [
  { id: 'c-food', name: 'Dining', isSystem: true, icon: 'utensils', color: 'orange' },
  { id: 'c-travel', name: 'Travel', isSystem: true, icon: 'plane', color: 'blue' },
  { id: 'c-own', name: 'Chess club', isSystem: false, icon: 'trophy', color: 'pink' },
];

/** The answers most of these tests need. Called before each, after the mocks are cleared. */
export function answerPlainly(api: typeof import('../api/endpoints')) {
  const t = jest.mocked(api.transactionsApi);
  t.summary.mockResolvedValue(someTotals({ count: 1 }));
  t.explanation.mockResolvedValue({ decisionSource: 'RULE', summary: 'This payee is always Dining.', evidence: [] });
  t.source.mockResolvedValue({
    available: false, sourceLabel: 'MANUAL', statementDeleted: false, statementImportId: null, fileName: null, rowPosition: null, importedAt: null, accountName: null,
    statementPeriodStart: null, statementPeriodEnd: null,
  });
  t.similar.mockResolvedValue({ similar: 0, keptByUser: 0 });
  // Clearing a mock leaves its answer, so what one test asked for would be there in the next.
  t.search.mockRejectedValue(new Error('not in this test'));
  jest.mocked(api.peopleApi.personOf).mockRejectedValue(new Error('not in this test'));
  jest.mocked(api.categoriesApi.list).mockResolvedValue(theCategories);
  jest.mocked(api.entitlementsApi.mine).mockResolvedValue({ planCode: 'FREE', features: {} } as never);
  jest.mocked(api.peopleApi.billShares).mockResolvedValue([] as never);
  jest.mocked(api.eventsApi.ofBill).mockResolvedValue(null as never);
}

function Screen({ rows, share }: { rows: Transaction[]; share?: number }) {
  const { open, changeCategory, confirmDelete, anyOpen, windows } = usePaymentWindows({
    tabBar: 0,
    rows, accounts: theAccounts, categories: theCategories, others: share === undefined ? {} : { [rows[0].id]: share }, total: 120, onNearEnd: () => {},
  });
  return (
    <>
      <Text>{anyOpen ? 'a window is open' : 'no window is open'}</Text>
      {rows.map((t) => (
        <Pressable key={t.id} testID={`row-${t.id}`} accessibilityRole="button" accessibilityLabel={`row ${t.id}`} onPress={() => open(t)} onLongPress={() => confirmDelete(t)}>
          <Pressable testID={`tile-${t.id}`} accessibilityRole="button" accessibilityLabel={`tile ${t.id}`} onPress={() => changeCategory(t)} />
        </Pressable>
      ))}
      {windows}
    </>
  );
}

const mounted: { unmount: () => void }[] = [];
export const unmountAll = () => mounted.splice(0).forEach((m) => m.unmount());

export function showRows(rows: Transaction[], share?: number) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const tree = (now: Transaction[]) => (
    <QueryClientProvider client={client}><ToastProvider><Screen rows={now} share={share} /></ToastProvider></QueryClientProvider>
  );
  const drawn = render(tree(rows));
  mounted.push(drawn);
  return { client, rows: (now: Transaction[]) => drawn.rerender(tree(now)) };
}

export const openRow = (id: string) => fireEvent.press(screen.getByTestId(`row-${id}`));
export const openTile = (id: string) => fireEvent.press(screen.getByTestId(`tile-${id}`));
export const press = (name: string | RegExp) => fireEvent.press(screen.getByRole('button', { name }));
export const button = (name: string | RegExp) => screen.queryByRole('button', { name });
export const isClosed = () => waitFor(() => expect(screen.getByText('no window is open')).toBeTruthy());

/** Presses a button of the alert asked last. */
export function answerAlert(alert: jest.SpyInstance<void, Parameters<typeof AppAlert.alert>>, text: string) {
  const buttons = alert.mock.calls.at(-1)![2]!;
  const found = buttons.find((b) => b.text === text);
  if (!found) throw new Error(`no "${text}" among ${buttons.map((b) => b.text).join(', ')}`);
  return found.onPress?.();
}

/** How a request fails when the server answers with this. */
export const refused = (status: number, errorCode: string) => Object.assign(new Error('no'), { isAxiosError: true, response: { status, data: { errorCode, message: 'server words' } } });
