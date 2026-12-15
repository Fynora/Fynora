import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { peopleApi } from '../../api/endpoints';
import { WhosePicker } from './WhosePicker';

// Every name here is invented.
vi.mock('../../api/endpoints', () => ({ peopleApi: { whose: vi.fn() } }));
const whose = vi.mocked(peopleApi.whose);

function renderPicker(onPick = vi.fn()) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <WhosePicker txnId="t1" disabled={false} onPick={onPick} onClose={vi.fn()} />
    </QueryClientProvider>,
  );
  return onPick;
}

describe('WhosePicker', () => {
  beforeEach(() => { whose.mockReset(); });

  it('says who already has a typed name, offers them, and still lets a new person be saved', async () => {
    whose.mockImplementation(async (_txn, q) => (q
      ? [
          { personKey: 'manual:1', label: 'Flatmate C', latest: '2026-11-02', typed: true },
          { personKey: 'manual:2', label: 'Flatmate Cee', latest: null, typed: true },
        ]
      : []));
    const onPick = renderPicker();
    fireEvent.click(await screen.findByRole('button', { name: 'Someone new' }));
    fireEvent.change(screen.getByLabelText('Their name'), { target: { value: '  flatmate   c ' } });

    expect(await screen.findByText('You already have someone called Flatmate C. Is it them?')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Flatmate Cee/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Latest payment/ })).toHaveTextContent('Flatmate C');
    expect(whose).toHaveBeenLastCalledWith('t1', 'flatmate   c');

    await userEvent.type(screen.getByLabelText('Their name'), '{Enter}');
    expect(onPick).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /Latest payment/ }));
    expect(onPick).toHaveBeenCalledWith({ personKey: 'manual:1' }, 'Flatmate C');
    fireEvent.click(screen.getByRole('button', { name: 'Save as someone new' }));
    expect(onPick).toHaveBeenLastCalledWith({ newName: 'flatmate   c' }, 'flatmate   c');
  });

  it('checks the name itself when Save is pressed before the check came back', async () => {
    whose.mockImplementation(async (_txn, q) => (q
      ? [{ personKey: 'manual:1', label: 'Flatmate C', latest: null, typed: true }]
      : []));
    const onPick = renderPicker();
    fireEvent.click(await screen.findByRole('button', { name: 'Someone new' }));
    fireEvent.change(screen.getByLabelText('Their name'), { target: { value: 'Flatmate C' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText('You already have someone called Flatmate C. Is it them?')).toBeInTheDocument();
    expect(onPick).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Save as someone new' }));
    expect(onPick).toHaveBeenCalledWith({ newName: 'Flatmate C' }, 'Flatmate C');
  });

  it('saves straight away when the early check finds no one, or cannot be made', async () => {
    whose.mockResolvedValue([]);
    const onPick = renderPicker();
    fireEvent.click(await screen.findByRole('button', { name: 'Someone new' }));
    fireEvent.change(screen.getByLabelText('Their name'), { target: { value: 'Asha' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onPick).toHaveBeenCalledWith({ newName: 'Asha' }, 'Asha'));

    whose.mockImplementation(async () => { throw new Error('offline'); });
    fireEvent.change(screen.getByLabelText('Their name'), { target: { value: 'Ravi' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onPick).toHaveBeenLastCalledWith({ newName: 'Ravi' }, 'Ravi'));
  });

  it('names how many share the name when there are several', async () => {
    whose.mockImplementation(async (_txn, q) => (q
      ? [
          { personKey: 'manual:1', label: 'Asha', latest: '2026-11-02', typed: true },
          { personKey: 'manual:2', label: 'ASHA', latest: null, typed: true },
        ]
      : []));
    renderPicker();
    fireEvent.click(await screen.findByRole('button', { name: 'Someone new' }));
    fireEvent.change(screen.getByLabelText('Their name'), { target: { value: 'Asha' } });

    expect(await screen.findByText('You already have 2 people called Asha. Is it one of them?')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Typed in by you/ })).toHaveTextContent('ASHA');
  });

  it('shows no hint, and a plain Save, for a name no one has', async () => {
    whose.mockImplementation(async (_txn, q) => (q
      ? [{ personKey: 'manual:1', label: 'Asha Sample', latest: null, typed: true }]
      : []));
    const onPick = renderPicker();
    fireEvent.click(await screen.findByRole('button', { name: 'Someone new' }));
    fireEvent.change(screen.getByLabelText('Their name'), { target: { value: 'Asha' } });

    await waitFor(() => expect(whose).toHaveBeenLastCalledWith('t1', 'Asha'));
    expect(screen.queryByText(/You already have/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save' })).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Their name'), '{Enter}');
    expect(onPick).toHaveBeenCalledWith({ newName: 'Asha' }, 'Asha');
  });

  it('tells apart two people of one name in the list by their latest payment', async () => {
    whose.mockResolvedValue([
      { personKey: 'manual:1', label: 'Flatmate C', latest: '2026-12-01', typed: true },
      { personKey: 'manual:2', label: 'Flatmate C', latest: null, typed: true },
      { personKey: 'vpa:asha', label: 'Asha Sample', latest: '2026-11-25', typed: false },
    ]);
    const onPick = renderPicker();
    expect(await screen.findByRole('button', { name: /Flatmate C.*Latest payment/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Asha Sample/ })).not.toHaveTextContent('Latest payment');
    fireEvent.click(screen.getByRole('button', { name: /Flatmate C.*Latest payment/ }));
    expect(onPick).toHaveBeenCalledWith({ personKey: 'manual:1' }, 'Flatmate C');
  });

  it('keeps the people it has shown when a later refresh fails', async () => {
    whose.mockResolvedValueOnce([{ personKey: 'manual:1', label: 'Flatmate C', latest: null, typed: true }]);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <WhosePicker txnId="t1" disabled={false} onPick={vi.fn()} onClose={vi.fn()} />
      </QueryClientProvider>,
    );
    expect(await screen.findByRole('button', { name: /Flatmate C/ })).toBeInTheDocument();

    whose.mockRejectedValueOnce(new Error('offline'));
    await client.invalidateQueries({ queryKey: ['people'] });
    await waitFor(() => expect(whose).toHaveBeenCalledTimes(2));
    expect(screen.getByRole('button', { name: /Flatmate C/ })).toBeInTheDocument();
    expect(screen.queryByText("We couldn't load your people. Close this and try again.")).not.toBeInTheDocument();
  });
});
