import { render, screen, waitFor } from '@testing-library/react-native';
import { Text } from 'react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { aiInsightsApi, insightsApi, type LookAtServerRow } from '../api/endpoints';
import { useInsightsLookAtCount } from './useInsightsLookAtCount';

jest.mock('../api/endpoints', () => ({
  insightsApi: { acknowledgements: jest.fn() },
  aiInsightsApi: { lookAt: jest.fn() },
}));

const acks = insightsApi.acknowledgements as jest.Mock;
const lookAt = aiInsightsApi.lookAt as jest.Mock;

// Every name and amount here is invented.
function price(item: string, over: Partial<LookAtServerRow> = {}): LookAtServerRow {
  return {
    kind: 'price-change', key: `PRICE_CHANGE|${item}`, ackKind: 'PRICE_CHANGE', ackItemKey: item, month: null, total: null,
    count: null, cardName: null, cardLast4: null, people: null, recurring: null, merchant: null, category: null,
    latestAmount: null, latestDate: null, current: null, priorAverage: null, whyAvailable: null,
    title: `${item} went up.`, detail: 'By ₹100.', payments: [], ...over,
  };
}
const send = (...rows: LookAtServerRow[]) => lookAt.mockResolvedValue({ rows, orderedByAi: false });

function Probe() {
  return <Text testID="count">{String(useInsightsLookAtCount())}</Text>;
}
function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(<QueryClientProvider client={client}><Probe /></QueryClientProvider>);
}
const reads = (n: string) => waitFor(() => expect(screen.getByTestId('count').props.children).toBe(n));

beforeEach(() => {
  acks.mockReset().mockResolvedValue([]);
  lookAt.mockReset();
});

describe('useInsightsLookAtCount', () => {
  it('counts the newest month\'s rows', async () => {
    send(price('a'), price('b'));
    show();
    await reads('2');
    expect(lookAt).toHaveBeenCalledWith();
  });

  it('leaves out a row marked done since, one kept for later, and one this app cannot show', async () => {
    send(price('a'), price('b'), price('c', { saved: true }), price('d', { kind: 'running-high' }));
    acks.mockResolvedValue([{ kind: 'PRICE_CHANGE', itemKey: 'b' }]);
    show();
    await reads('1');
  });

  it('is 0 while loading and when the rows cannot be read', async () => {
    lookAt.mockRejectedValue(new Error('down'));
    show();
    await reads('0');
    await waitFor(() => expect(lookAt).toHaveBeenCalled());
    await reads('0');
  });

  it('still counts when only the "Got it" list cannot be read', async () => {
    acks.mockRejectedValue(new Error('down'));
    send(price('a'));
    show();
    await reads('1');
  });
});
