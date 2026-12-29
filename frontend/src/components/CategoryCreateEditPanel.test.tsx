import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactElement } from 'react';
import { CategoryCreateEditPanel } from './CategoryCreateEditPanel';
import { categoriesApi } from '../api/endpoints';

vi.mock('../api/endpoints', () => ({
  categoriesApi: { list: vi.fn(), options: vi.fn(), create: vi.fn(), update: vi.fn() },
}));

// Both this component and the one it renders read/invalidate the shared ['categories'] react-query
// cache, so a provider is required. Fresh client per render keeps tests isolated.
function renderWithClient(ui: ReactElement) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const invalidated: unknown[][] = [];
  vi.spyOn(queryClient, 'invalidateQueries').mockImplementation((filters?: any) => {
    invalidated.push(filters?.queryKey);
    return Promise.resolve();
  });
  return { ...render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>), invalidated };
}

describe('CategoryCreateEditPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(categoriesApi.options).mockResolvedValue({
      icons: [
        { token: 'tag', label: 'Tag' }, { token: 'home', label: 'Home' }, { token: 'coffee', label: 'Coffee cup' },
        { token: 'cat', label: 'Cat' }, { token: 'film', label: 'Entertainment' },
      ],
      colors: [
        { token: 'gray', label: '#6b7280' }, { token: 'blue', label: '#2563eb' }, { token: 'orange', label: '#ea580c' },
        { token: 'red', label: '#dc2626' },
      ],
    });
    vi.mocked(categoriesApi.list).mockResolvedValue([
      { id: 'c-1', name: 'Coffee', isSystem: false, icon: 'coffee', color: 'orange' },
      { id: 'c-2', name: 'Rent', isSystem: true, icon: 'home', color: 'purple' },
    ]);
  });

  it('creates a category with the chosen name, icon, and color', async () => {
    const user = userEvent.setup();
    vi.mocked(categoriesApi.create).mockResolvedValue({
      id: '1', name: 'SIP', isSystem: false, icon: 'home', color: 'blue',
    });
    const onSaved = vi.fn();

    renderWithClient(
      <CategoryCreateEditPanel mode="create" initialName="SIP" onSaved={onSaved} onCancel={vi.fn()} />,
    );

    await screen.findByRole('button', { name: 'Home' });
    await user.click(screen.getByRole('button', { name: 'Home' }));
    await user.click(screen.getByRole('button', { name: 'blue' }));
    await user.click(screen.getByRole('button', { name: /save/i }));

    expect(categoriesApi.create).toHaveBeenCalledWith('SIP', 'home', 'blue');
    expect(onSaved).toHaveBeenCalledWith({ id: '1', name: 'SIP', isSystem: false, icon: 'home', color: 'blue' });
  });

  // This panel replaces CategoryCombobox's own trigger button in place when "+ New category" is
  // picked, and it swaps in outside the combobox too (MerchantGroupReviewCard, AskOnceCard). Either
  // way something that had focus a moment ago just unmounted, so the name field needs autoFocus or
  // a keyboard user is dropped back to the top of the document with no field selected.
  it('autofocuses the name field so keyboard entry can continue without an extra tab', () => {
    renderWithClient(
      <CategoryCreateEditPanel mode="create" initialName="" onSaved={vi.fn()} onCancel={vi.fn()} />,
    );

    expect(screen.getByPlaceholderText('Category name')).toHaveFocus();
  });

  // Adversarial review, minor 3. A rename changes the category's display name on every
  // transaction row showing it, so ['transactions'] is as stale as ['categories'] afterwards --
  // CategoryDeleteDialog already invalidates both after a reassignment for the same reason.
  it('invalidates transactions as well as categories after an edit, but not after a create', async () => {
    const user = userEvent.setup();
    vi.mocked(categoriesApi.update).mockResolvedValue({
      id: '1', name: 'SIP', isSystem: false, icon: 'tag', color: 'gray',
    });
    const edit = renderWithClient(
      <CategoryCreateEditPanel
        mode="edit" categoryId="1" initialName="Mutual Fund SIP" onSaved={vi.fn()} onCancel={vi.fn()}
      />,
    );
    await screen.findByRole('button', { name: 'Tag' });
    await user.click(screen.getByRole('button', { name: /save/i }));

    expect(edit.invalidated).toContainEqual(['categories']);
    expect(edit.invalidated).toContainEqual(['transactions']);
    edit.unmount();

    vi.mocked(categoriesApi.create).mockResolvedValue({
      id: '2', name: 'SIP', isSystem: false, icon: 'tag', color: 'gray',
    });
    const create = renderWithClient(
      <CategoryCreateEditPanel mode="create" initialName="SIP" onSaved={vi.fn()} onCancel={vi.fn()} />,
    );
    await screen.findByRole('button', { name: 'Tag' });
    await user.click(screen.getByRole('button', { name: /save/i }));

    expect(create.invalidated).toContainEqual(['categories']);
    expect(create.invalidated).not.toContainEqual(['transactions']);
  });

  it('shows why Fynora created this category, only in edit mode', async () => {
    renderWithClient(
      <CategoryCreateEditPanel
        mode="edit" categoryId="1" initialName="Pet Care"
        initialAiCreationReason="Pet supplies retailer, no existing match"
        onSaved={vi.fn()} onCancel={vi.fn()}
      />,
    );

    expect(await screen.findByText(/pet supplies retailer/i)).toBeInTheDocument();
  });

  it('does not show a Fynora banner for a manually-created category', async () => {
    renderWithClient(
      <CategoryCreateEditPanel mode="edit" categoryId="1" initialName="SIP" onSaved={vi.fn()} onCancel={vi.fn()} />,
    );

    await screen.findByRole('button', { name: 'Tag' });
    expect(screen.queryByText(/created by fynora/i)).not.toBeInTheDocument();
  });

  it('cannot save a blank name', async () => {
    const user = userEvent.setup();
    renderWithClient(<CategoryCreateEditPanel mode="create" initialName="" onSaved={vi.fn()} onCancel={vi.fn()} />);
    await screen.findByRole('button', { name: 'Tag' });

    expect(saveButton()).toBeDisabled();
    await user.type(nameField(), '   {Enter}');
    expect(saveButton()).toBeDisabled();
    expect(categoriesApi.create).not.toHaveBeenCalled();
  });

  describe('the preview and what it suggests', () => {
    it('shows the name as it is typed, with an icon and colour from it', async () => {
      const user = userEvent.setup();
      renderWithClient(<CategoryCreateEditPanel mode="create" onSaved={vi.fn()} onCancel={vi.fn()} />);
      await screen.findByRole('button', { name: 'Tag' });
      expect(screen.getByTestId('category-preview')).toHaveTextContent('New category');
      expect(chosen()).toEqual(['gray', 'Tag']);

      await user.type(nameField(), 'Coffee beans');
      expect(screen.getByTestId('category-preview')).toHaveTextContent('Coffee beans');
      expect(chosen()).toEqual(['orange', 'Coffee cup']);

      await user.clear(nameField());
      expect(chosen()).toEqual(['gray', 'Tag']);
    });

    it('shows the icons from the top while there is nothing to suggest', async () => {
      const user = userEvent.setup();
      renderWithClient(<CategoryCreateEditPanel mode="create" onSaved={vi.fn()} onCancel={vi.fn()} />);
      const icons = (await screen.findByRole('group', { name: 'Money and work' })).parentElement!;
      // The plain tag is in the last group: bringing it into sight would open the list at its end.
      const at = (top: number, bottom: number) => () => ({ top, bottom }) as DOMRect;
      icons.getBoundingClientRect = at(0, 200);
      screen.getByRole('button', { name: 'Tag' }).getBoundingClientRect = at(900, 940);
      screen.getByRole('button', { name: 'Cat' }).getBoundingClientRect = at(500, 540);

      await user.type(nameField(), 'Cat');
      expect(icons.scrollTop).toBe(468);
      await user.clear(nameField());
      expect(icons.scrollTop).toBe(0);
    });

    it('leaves an icon the person picked alone, and goes on suggesting the colour', async () => {
      const user = userEvent.setup();
      renderWithClient(<CategoryCreateEditPanel mode="create" onSaved={vi.fn()} onCancel={vi.fn()} />);
      await user.click(await screen.findByRole('button', { name: 'Home' }));
      await user.type(nameField(), 'Cat food');
      expect(chosen()).toEqual(['red', 'Home']);
    });

    it('leaves a colour the person picked alone, and goes on suggesting the icon', async () => {
      const user = userEvent.setup();
      renderWithClient(<CategoryCreateEditPanel mode="create" onSaved={vi.fn()} onCancel={vi.fn()} />);
      await user.click(await screen.findByRole('button', { name: 'blue' }));
      await user.type(nameField(), 'Cat food');
      expect(chosen()).toEqual(['blue', 'Cat']);
    });

    it('suggests only what the server offers', async () => {
      const user = userEvent.setup();
      vi.mocked(categoriesApi.create).mockResolvedValue({ id: '9', name: 'Movies', isSystem: false, icon: 'tag', color: 'gray' });
      renderWithClient(<CategoryCreateEditPanel mode="create" initialName="Movies" onSaved={vi.fn()} onCancel={vi.fn()} />);
      await screen.findByRole('button', { name: 'Tag' });
      await user.click(saveButton());
      // The clapperboard and magenta it would suggest are not in this server's lists.
      expect(categoriesApi.create).toHaveBeenCalledWith('Movies', 'tag', 'gray');
    });

    it('never changes the look of a category being edited, and shows an older icon it still has', async () => {
      const user = userEvent.setup();
      vi.mocked(categoriesApi.update).mockResolvedValue({ id: 'c-9', name: 'Cat films', isSystem: false, icon: 'film', color: 'blue' });
      renderWithClient(
        <CategoryCreateEditPanel mode="edit" categoryId="c-9" initialName="Films" initialIcon="film" initialColor="blue"
          onSaved={vi.fn()} onCancel={vi.fn()} />,
      );
      expect(await screen.findByRole('group', { name: 'In use now' })).toBeInTheDocument();
      await user.clear(nameField());
      await user.type(nameField(), 'Cat films');
      expect(chosen()).toEqual(['blue', 'Entertainment']);
      await user.click(saveButton());
      expect(categoriesApi.update).toHaveBeenCalledWith('c-9', { name: 'Cat films', icon: 'film', color: 'blue' });
    });

    it('does not guess a look for a category being edited that came without one', async () => {
      renderWithClient(
        <CategoryCreateEditPanel mode="edit" categoryId="c-9" initialName="Cat food" onSaved={vi.fn()} onCancel={vi.fn()} />,
      );
      await screen.findByRole('button', { name: 'Tag' });
      expect(chosen()).toEqual(['gray', 'Tag']);
    });

    it('does not offer the older icons for a new category', async () => {
      renderWithClient(<CategoryCreateEditPanel mode="create" onSaved={vi.fn()} onCancel={vi.fn()} />);
      await screen.findByRole('button', { name: 'Tag' });
      expect(screen.queryByRole('button', { name: 'Entertainment' })).not.toBeInTheDocument();
    });
  });

  describe('a name that is already used', () => {
    it('says so, whatever its capitals and spaces, and uses that category', async () => {
      const user = userEvent.setup();
      const onSaved = vi.fn();
      renderWithClient(<CategoryCreateEditPanel mode="create" initialName="  coffee " onSaved={onSaved} onCancel={vi.fn()} />);
      expect(await screen.findByText('You already have Coffee')).toBeInTheDocument();
      expect(saveButton()).toBeDisabled();
      expect(nameField()).toHaveAttribute('aria-invalid', 'true');
      await user.type(nameField(), '{Enter}');
      expect(categoriesApi.create).not.toHaveBeenCalled();

      await user.click(screen.getByRole('button', { name: 'Use Coffee' }));
      expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ id: 'c-1', name: 'Coffee' }));
    });

    it('is not offered where that category is being deleted', async () => {
      renderWithClient(
        <CategoryCreateEditPanel mode="create" initialName="Coffee" excludeCategoryId="c-1" onSaved={vi.fn()} onCancel={vi.fn()} />,
      );
      expect(await screen.findByText('You already have Coffee')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Use Coffee' })).not.toBeInTheDocument();
    });

    it('lets a category change only the capitals of its own name, and not take another’s', async () => {
      const user = userEvent.setup();
      renderWithClient(
        <CategoryCreateEditPanel mode="edit" categoryId="c-1" initialName="Coffee" initialIcon="coffee" initialColor="orange"
          onSaved={vi.fn()} onCancel={vi.fn()} />,
      );
      await screen.findByRole('button', { name: 'Tag' });
      await user.clear(nameField());
      await user.type(nameField(), 'COFFEE');
      expect(screen.queryByText(/you already have/i)).not.toBeInTheDocument();
      expect(saveButton()).toBeEnabled();

      await user.clear(nameField());
      await user.type(nameField(), 'rent');
      expect(screen.getByText('You already have Rent')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Use Rent' })).not.toBeInTheDocument();
      expect(saveButton()).toBeDisabled();
    });

    it('is not said of the category just made, which a second press uses again', async () => {
      const user = userEvent.setup();
      const made = { id: 'c-3', name: 'Tea', isSystem: false, icon: 'tag', color: 'gray' };
      vi.mocked(categoriesApi.create).mockResolvedValue(made);
      const onSaved = vi.fn();
      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      render(
        <QueryClientProvider client={client}>
          <CategoryCreateEditPanel mode="create" initialName="Tea" initialIcon="tag" initialColor="gray" onSaved={onSaved} onCancel={vi.fn()} />
        </QueryClientProvider>,
      );
      await screen.findByRole('button', { name: 'Tag' });
      vi.mocked(categoriesApi.list).mockResolvedValue([made]);
      await user.click(saveButton());
      await waitFor(() => expect(client.getQueryData(['categories'])).toEqual([made]));
      expect(screen.queryByText(/you already have/i)).not.toBeInTheDocument();

      await user.click(saveButton());
      expect(categoriesApi.create).toHaveBeenCalledTimes(1);
      expect(categoriesApi.update).not.toHaveBeenCalled();
      expect(onSaved.mock.calls).toEqual([[made], [made]]);

      // A different colour by then changes that category, rather than making another.
      const changed = { ...made, color: 'blue' };
      vi.mocked(categoriesApi.update).mockResolvedValue(changed);
      await user.click(screen.getByRole('button', { name: 'blue' }));
      await user.click(saveButton());
      expect(categoriesApi.update).toHaveBeenCalledWith('c-3', { name: 'Tea', icon: 'tag', color: 'blue' });
      expect(categoriesApi.create).toHaveBeenCalledTimes(1);
      expect(onSaved).toHaveBeenLastCalledWith(changed);
    });
  });

  it('saves on Enter without sending a form it sits in', async () => {
    const user = userEvent.setup();
    vi.mocked(categoriesApi.create).mockResolvedValue({ id: '1', name: 'SIP', isSystem: false, icon: 'tag', color: 'gray' });
    const onSubmit = vi.fn((e: { preventDefault: () => void }) => e.preventDefault());
    renderWithClient(
      <form onSubmit={onSubmit}>
        <CategoryCreateEditPanel mode="create" initialName="Zumba" onSaved={vi.fn()} onCancel={vi.fn()} />
      </form>,
    );
    await user.type(nameField(), '{Enter}');
    expect(categoriesApi.create).toHaveBeenCalledTimes(1);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('still makes a category when the icons cannot be loaded', async () => {
    const user = userEvent.setup();
    vi.mocked(categoriesApi.options).mockRejectedValue(new Error('offline'));
    vi.mocked(categoriesApi.create).mockResolvedValue({ id: '1', name: 'Zumba', isSystem: false, icon: 'tag', color: 'gray' });
    renderWithClient(<CategoryCreateEditPanel mode="create" initialName="Zumba" onSaved={vi.fn()} onCancel={vi.fn()} />);
    expect(await screen.findByText("We couldn't load icons and colors.")).toBeInTheDocument();
    await user.click(saveButton());
    expect(categoriesApi.create).toHaveBeenCalledWith('Zumba', 'tag', 'gray');
  });

  it('shows the server’s reason when saving fails', async () => {
    const user = userEvent.setup();
    vi.mocked(categoriesApi.create).mockRejectedValue({ response: { data: { message: 'Not this time.' } } });
    renderWithClient(<CategoryCreateEditPanel mode="create" initialName="Zumba" onSaved={vi.fn()} onCancel={vi.fn()} />);
    await user.click(saveButton());
    expect(await screen.findByRole('alert')).toHaveTextContent('Not this time.');
    expect(saveButton()).toBeEnabled();
  });
});

const nameField = () => screen.getByPlaceholderText('Category name');
const saveButton = () => screen.getByRole('button', { name: 'Save' });
/** The chosen colour, then the chosen icon. */
const chosen = () => screen.getAllByRole('button', { pressed: true }).map((b) => b.getAttribute('aria-label'));

describe('CategoryCreateEditPanel — closed while saving', () => {
  const FOOD = { id: 'c-9', name: 'Food', isSystem: false, icon: 'utensils', color: 'orange' };

  it('still passes on a new name, which the screen would otherwise go on using the old one for', async () => {
    let finish = () => {};
    vi.mocked(categoriesApi.update).mockImplementation(() => new Promise((r) => { finish = () => r({ ...FOOD, name: 'Meals' }); }));
    const onSaved = vi.fn();
    const { unmount } = renderWithClient(
      <CategoryCreateEditPanel mode="edit" categoryId="c-9" initialName="Food" initialIcon="utensils" initialColor="orange" onSaved={onSaved} onCancel={vi.fn()} />);
    await userEvent.type(screen.getByDisplayValue('Food'), 's');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    unmount();
    finish();
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith({ ...FOOD, name: 'Meals' }));
  });
});
