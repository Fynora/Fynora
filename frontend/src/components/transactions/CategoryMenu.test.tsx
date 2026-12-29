import { useState } from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { categoriesApi, peopleApi, transactionsApi, type CategoryOption } from '../../api/endpoints';
import type { Transaction } from '../../types';
import { CategoryMenu, placeBox } from './CategoryMenu';
import { ChangeNote, type Change } from './ChangeNote';

vi.mock('../../api/endpoints', () => ({
  categoriesApi: { list: vi.fn(), options: vi.fn(), create: vi.fn(), update: vi.fn(), usage: vi.fn(), delete: vi.fn() },
  transactionsApi: { similar: vi.fn(), updateCategory: vi.fn(), undoCategory: vi.fn() },
  peopleApi: { personOf: vi.fn(), person: vi.fn(), setRelationship: vi.fn() },
}));

const categories = ['Food', 'Shopping', 'Travel'].map((name, i) => ({ id: `c${i}`, name, icon: 'tag', color: 'blue', isSystem: i > 0 })) as CategoryOption[];
const payment = { id: 't1', categoryId: 'c0', categoryName: 'Food', type: 'EXPENSE', needsCategoryReview: false, description: 'Sample Shop', merchant: 'sample shop' } as Transaction;
const onChanged = vi.fn();

function Page({ t, confirm }: { t: Transaction; confirm?: boolean }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [change, setChange] = useState<Change | null>(null);
  return (
    <>
      <button type="button" onClick={(e) => setAnchor(e.currentTarget)}>Category: Food. Change</button>
      <p>Elsewhere</p>
      {anchor && <CategoryMenu transaction={t} anchor={anchor} confirm={confirm} categories={categories} onClose={() => setAnchor(null)} onSaved={(c) => { setChange(c); onChanged(); }} />}
      <ChangeNote change={change} onUndone={onChanged} onClose={() => setChange(null)} />
    </>
  );
}
async function open(t = payment, confirm = false) {
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Page t={t} confirm={confirm} /></QueryClientProvider>);
  await userEvent.click(screen.getByRole('button', { name: 'Category: Food. Change' }));
}
const pick = (name: string) => userEvent.click(screen.getByRole('option', { name }));
const menu = () => screen.queryByRole('dialog', { name: /Category for/ });

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(categoriesApi.list).mockResolvedValue(categories);
  vi.mocked(categoriesApi.options).mockResolvedValue({ icons: [{ token: 'tag', label: 'Tag' }], colors: [{ token: 'blue', label: 'Blue' }] });
  vi.mocked(transactionsApi.similar).mockResolvedValue({ similar: 7, keptByUser: 2 });
  vi.mocked(transactionsApi.updateCategory).mockResolvedValue(payment);
  vi.mocked(transactionsApi.undoCategory).mockResolvedValue(payment);
  vi.mocked(peopleApi.personOf).mockRejectedValue(new Error('no one person'));
});

describe('confirming the category it has', () => {
  const asked = { ...payment, needsCategoryReview: true };
  it('asks which payments that is for, without the list first', async () => {
    await open(asked, true);
    await userEvent.click(await screen.findByRole('button', { name: 'Only this one' }));
    await waitFor(() => expect(transactionsApi.updateCategory).toHaveBeenCalledExactlyOnceWith('t1', 'Food', 'ONLY_THIS'));
    expect(await screen.findByText('Food is confirmed for this payment.')).toBeInTheDocument();
  });
  it('saves at once when there is only this one', async () => {
    vi.mocked(transactionsApi.similar).mockResolvedValue({ similar: 0, keptByUser: 0 });
    await open(asked, true);
    await waitFor(() => expect(transactionsApi.updateCategory).toHaveBeenCalledExactlyOnceWith('t1', 'Food', 'SIMILAR'));
  });
});

describe('the same choice again after Undo', () => {
  it('says it was saved, with Undo, and not "Undone."', async () => {
    await open();
    const choose = async () => {
      await pick('Shopping');
      await userEvent.click(await screen.findByRole('button', { name: 'Only this one' }));
    };
    await choose();
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    expect(await screen.findByText('Undone.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Category: Food. Change' }));
    await choose();
    expect(await screen.findByText('Saved. Only this payment is now Shopping.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Undo' })).toBeInTheDocument();
  });
});

describe('which payments', () => {
  it('asks inside the menu, and sends nothing before the answer', async () => {
    await open();
    await pick('Shopping');
    expect(await within(menu()!).findByRole('heading', { name: 'Shopping for which payments?' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Only this one' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'All 8, and future ones' })).toBeInTheDocument();
    expect(screen.getByText('2 you sorted yourself will stay as they are.')).toBeInTheDocument();
    expect(transactionsApi.updateCategory).not.toHaveBeenCalled();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(menu()).not.toBeInTheDocument());
    expect(transactionsApi.updateCategory).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Category: Food. Change' })).toHaveFocus();
  });

  it('changes only this one, and takes it back with Undo', async () => {
    await open();
    await pick('Shopping');
    await userEvent.click(await screen.findByRole('button', { name: 'Only this one' }));
    expect(await screen.findByText('Saved. Only this payment is now Shopping.')).toBeInTheDocument();
    expect(transactionsApi.updateCategory).toHaveBeenCalledExactlyOnceWith('t1', 'Shopping', 'ONLY_THIS');
    expect(menu()).not.toBeInTheDocument();
    expect(onChanged).toHaveBeenCalledOnce();
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(await screen.findByText('Undone.')).toBeInTheDocument();
    expect(transactionsApi.undoCategory).toHaveBeenCalledExactlyOnceWith('t1');
    expect(onChanged).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument();
  });

  it('says when it is too late to undo, and when undo did not go through', async () => {
    vi.mocked(transactionsApi.undoCategory).mockRejectedValueOnce(new Error('offline')).mockRejectedValue({ response: { status: 409 } });
    await open();
    await pick('Shopping');
    await userEvent.click(await screen.findByRole('button', { name: 'Only this one' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    expect(await screen.findByText("Couldn't undo that. Try again.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(await screen.findByText("This change can't be undone any more.")).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument();
  });

  it('changes all of them, says how many, and offers no Undo', async () => {
    await open();
    await pick('Shopping');
    await userEvent.click(await screen.findByRole('button', { name: 'All 8, and future ones' }));
    expect(await screen.findByText('Saved for 8 payments. Future payments to Sample Shop will be Shopping.')).toBeInTheDocument();
    expect(transactionsApi.updateCategory).toHaveBeenCalledWith('t1', 'Shopping', 'SIMILAR');
    expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument();
  });

  it('does not ask when there is no other payment', async () => {
    vi.mocked(transactionsApi.similar).mockResolvedValue({ similar: 0, keptByUser: 1 });
    await open({ ...payment, type: 'INCOME' });
    await pick('Shopping');
    expect(await screen.findByText('Saved. Future payments from Sample Shop will be Shopping.')).toBeInTheDocument();
    expect(transactionsApi.updateCategory).toHaveBeenCalledWith('t1', 'Shopping', 'SIMILAR');
    expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument();
  });

  it('sends no choice when the others could not be counted', async () => {
    vi.mocked(transactionsApi.similar).mockRejectedValue(new Error('offline'));
    await open();
    await pick('Shopping');
    expect(await screen.findByText('Saved. This payment is now Shopping.')).toBeInTheDocument();
    expect(transactionsApi.updateCategory).toHaveBeenCalledWith('t1', 'Shopping', undefined);
  });

  it('asks about a person with a tag as before, and takes the tag off on No', async () => {
    vi.mocked(peopleApi.personOf).mockResolvedValue({ personKey: 'p1', label: 'Sample Cook' } as never);
    vi.mocked(peopleApi.person).mockResolvedValue({ relationship: 'COOK' } as never);
    vi.mocked(peopleApi.setRelationship).mockResolvedValue({ filed: 0, undoId: null });
    await open();
    await pick('Shopping');
    expect(await within(menu()!).findByRole('heading', { name: 'Is Sample Cook still your Cook?' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'No' }));
    await waitFor(() => expect(transactionsApi.updateCategory).toHaveBeenCalledWith('t1', 'Shopping', 'SIMILAR'));
    expect(peopleApi.setRelationship).toHaveBeenCalledWith('p1', null);
  });
});

describe('saving', () => {
  it('keeps the menu open and says so when it fails', async () => {
    vi.mocked(transactionsApi.updateCategory).mockRejectedValue(new Error('offline'));
    await open();
    await pick('Shopping');
    await userEvent.click(await screen.findByRole('button', { name: 'Only this one' }));
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't save. The category is still Food.");
    expect(menu()).toBeInTheDocument();
    expect(onChanged).not.toHaveBeenCalled();
    expect(screen.getByRole('option', { name: 'Shopping' })).toBeInTheDocument();
  });

  it('confirms the category a payment to check already has', async () => {
    await open({ ...payment, needsCategoryReview: true });
    await pick('Food');
    await userEvent.click(await screen.findByRole('button', { name: 'Only this one' }));
    expect(await screen.findByText('Food is confirmed for this payment.')).toBeInTheDocument();
    expect(transactionsApi.updateCategory).toHaveBeenCalledWith('t1', 'Food', 'ONLY_THIS');
  });

  it('only closes when the category it has is picked and there is nothing to check', async () => {
    await open();
    await pick('Food');
    expect(menu()).not.toBeInTheDocument();
    expect(transactionsApi.similar).not.toHaveBeenCalled();
    expect(transactionsApi.updateCategory).not.toHaveBeenCalled();
  });

  it('drops an answer that arrives after the menu was closed', async () => {
    let answer: (v: never) => void = () => {};
    vi.mocked(transactionsApi.similar).mockReturnValue(new Promise((r) => { answer = r; }));
    await open();
    await pick('Shopping');
    await waitFor(() => expect(transactionsApi.similar).toHaveBeenCalled());
    await userEvent.keyboard('{Escape}');
    answer({ similar: 0, keptByUser: 0 } as never);
    await Promise.resolve();
    expect(transactionsApi.updateCategory).not.toHaveBeenCalled();
  });
});

describe('the box', () => {
  it('opens on the search, moves with the arrow keys and picks with Enter', async () => {
    await open();
    expect(screen.getByRole('textbox', { name: 'Search categories' })).toHaveFocus();
    expect(screen.getByRole('option', { name: 'Food' })).toHaveAttribute('aria-selected', 'true');
    await userEvent.keyboard('{ArrowDown}{ArrowDown}');
    expect(screen.getByRole('option', { name: 'Shopping' })).toHaveFocus();
    await userEvent.keyboard('{ArrowUp}{ArrowUp}');
    expect(screen.getByRole('textbox', { name: 'Search categories' })).toHaveFocus();
    await userEvent.keyboard('trav{Enter}');
    expect(await screen.findByRole('heading', { name: 'Travel for which payments?' })).toBeInTheDocument();
  });

  it('closes on a press outside', async () => {
    await open();
    fireEvent.pointerDown(screen.getByText('Elsewhere'));
    expect(menu()).not.toBeInTheDocument();
  });

  it('makes a new category and uses it, and Escape goes back to the list first', async () => {
    vi.mocked(categoriesApi.create).mockResolvedValue({ id: 'c9', name: 'Pets', icon: 'tag', color: 'blue', isSystem: false });
    await open();
    await userEvent.click(screen.getByRole('button', { name: 'New category' }));
    expect(screen.getByTestId('category-preview')).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    expect(screen.getByRole('option', { name: 'Shopping' })).toBeInTheDocument();
    await userEvent.type(screen.getByRole('textbox', { name: 'Search categories' }), 'Pets');
    await userEvent.click(screen.getByRole('button', { name: 'Create "Pets"' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('heading', { name: 'Pets for which payments?' })).toBeInTheDocument();
  });
});

describe('where the box goes', () => {
  const at = (top: number, left: number) => ({ top, bottom: top + 36, left });
  it('opens below, inside the window', () => {
    expect(placeBox(at(100, 500), { width: 1440, height: 900 })).toEqual({ left: 500, width: 340, top: 142, maxHeight: 440 });
  });
  it('opens above near the bottom', () => {
    expect(placeBox(at(800, 500), { width: 1440, height: 900 })).toEqual({ left: 500, width: 340, bottom: 106, maxHeight: 440 });
  });
  it('keeps to a narrow screen', () => {
    expect(placeBox(at(300, 350), { width: 390, height: 700 })).toMatchObject({ left: 42, width: 340 });
    expect(placeBox(at(300, 200), { width: 320, height: 700 })).toMatchObject({ left: 8, width: 304 });
  });
  it('never runs over the edge when there is little room either way', () => {
    const { top, maxHeight } = placeBox(at(100, 0), { width: 700, height: 360 });
    expect(top! + maxHeight).toBeLessThanOrEqual(352);
  });
});
