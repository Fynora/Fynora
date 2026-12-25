import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Dimensions, StyleSheet } from 'react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { insightsApi, peopleApi, type UploadNews } from '../../api/endpoints';
import { UploadNewsCard } from './UploadNewsCard';

// Every name and amount here is invented.
jest.mock('../../api/endpoints', () => ({
  peopleApi: { uploadNews: jest.fn() },
  insightsApi: { acknowledge: jest.fn() },
}));

const NEWS: UploadNews = {
  uploadKey: 'upload-1',
  uploadedAt: '2026-11-02T10:00:00Z',
  from: '2026-10-01',
  to: '2026-10-31',
  linked: [{ billId: 'b1', billLabel: 'Rent', billDate: '2026-10-01', shares: 2, amount: 15000 }],
  toAnswer: 2,
  missing: [
    { kind: 'SHARE', personKey: 'vpa:flatmate.a', label: 'Flatmate A', forLabel: 'Rent', due: '2026-10-04', billDate: '2026-10-01', amount: 7500 },
    { kind: 'PART', personKey: 'vpa:friend.k', label: 'Friend K', forLabel: 'Food', due: '2026-10-12', billDate: '2026-10-12', amount: 1000 },
    { kind: 'PART', personKey: 'vpa:friend.m', label: 'Friend M', forLabel: 'Rent', due: '2026-10-20', billDate: '2026-09-28', amount: 2000 },
  ],
};

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(
    <QueryClientProvider client={client}>
      <UploadNewsCard />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  jest.mocked(peopleApi.uploadNews).mockReset().mockResolvedValue(NEWS);
  jest.mocked(insightsApi.acknowledge).mockReset().mockResolvedValue(undefined);
});

let dimensions: jest.SpyInstance | undefined;
function textSize(fontScale: number) {
  dimensions = jest.spyOn(Dimensions, 'get').mockReturnValue({ width: 320, height: 640, scale: 2, fontScale });
}
afterEach(() => { dimensions?.mockRestore(); dimensions = undefined; });

describe('UploadNewsCard', () => {
  it.each([[1, 'row'], [2, 'column']])('at text size %s puts the amounts in a %s, so no word breaks in the middle', async (size, direction) => {
    textSize(size);
    show();
    await screen.findByText('From your latest upload');
    const lines = screen.getAllByTestId('upload-line');
    expect(lines).toHaveLength(4);
    for (const line of lines) expect(StyleSheet.flatten(line.props.style).flexDirection).toBe(direction);
  });

  it('says what the latest upload linked, how many to answer, and what has not come', async () => {
    show();
    await screen.findByText('From your latest upload');
    expect(screen.getByText('From your latest upload')).toBeOnTheScreen();
    expect(screen.getByText('Matched 2 shares of Rent (Oct) to payments received')).toBeOnTheScreen();
    expect(screen.getByText('+₹15,000')).toBeOnTheScreen();
    expect(screen.getByText('2 payments with people to review in Worth a look.')).toBeOnTheScreen();
    expect(screen.getByText("No payment from Flatmate A for their share of Rent has shown up in your statements yet.")).toBeOnTheScreen();
    expect(screen.getByText('Usually comes on 4 Oct')).toBeOnTheScreen();
    expect(screen.getByText("No payment from Friend K for their part of Food has shown up in your statements yet.")).toBeOnTheScreen();
    expect(screen.getByText('Bill on 12 Oct')).toBeOnTheScreen();
    // A repeated split's part with its own due date says when it was due, not the bill's day.
    expect(screen.getByText("No payment from Friend M for their part of Rent has shown up in your statements yet.")).toBeOnTheScreen();
    expect(screen.getByText('Due on 20 Oct')).toBeOnTheScreen();
  });

  it('says one share and one payment in the singular', async () => {
    jest.mocked(peopleApi.uploadNews).mockResolvedValue({
      ...NEWS, linked: [{ ...NEWS.linked[0], shares: 1, amount: 7500 }], toAnswer: 1, missing: [],
    });
    show();
    await screen.findByText('Matched 1 share of Rent (Oct) to payments received');
    expect(screen.getByText('Matched 1 share of Rent (Oct) to payments received')).toBeOnTheScreen();
    expect(screen.getByText('1 payment with people to review in Worth a look.')).toBeOnTheScreen();
  });

  it('shows nothing with nothing to say', async () => {
    jest.mocked(peopleApi.uploadNews).mockResolvedValue(null);
    show();
    await waitFor(() => expect(peopleApi.uploadNews).toHaveBeenCalled());
    expect(screen.queryByText('From your latest upload')).not.toBeOnTheScreen();
  });

  it('shows nothing when the server has no such endpoint', async () => {
    jest.mocked(peopleApi.uploadNews).mockRejectedValue(Object.assign(new Error('Not found'), { response: { status: 404 } }));
    show();
    await waitFor(() => expect(peopleApi.uploadNews).toHaveBeenCalled());
    expect(screen.queryByText('From your latest upload')).not.toBeOnTheScreen();
  });

  it('hides it at once on Got it, saved under the upload', async () => {
    show();
    fireEvent.press(await screen.findByRole('button', { name: 'Got it: From your latest upload' }));
    expect(insightsApi.acknowledge).toHaveBeenCalledWith('UPLOAD_NEWS', 'upload-1');
    await waitFor(() => expect(screen.queryByText('From your latest upload')).not.toBeOnTheScreen());
  });

  it('keeps it and says so when Got it fails', async () => {
    jest.mocked(insightsApi.acknowledge).mockRejectedValue(new Error('offline'));
    show();
    fireEvent.press(await screen.findByRole('button', { name: 'Got it: From your latest upload' }));
    await screen.findByText("We couldn't hide this update. Please try again.");
    expect(screen.getByText("We couldn't hide this update. Please try again.")).toBeOnTheScreen();
    expect(screen.getByText('From your latest upload')).toBeOnTheScreen();
  });
});
