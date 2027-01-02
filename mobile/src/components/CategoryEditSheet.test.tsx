import { StyleSheet } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { CategoryEditSheet } from './CategoryEditSheet';
import { categoriesApi, type CategoryOption } from '../api/endpoints';
import { expectHaptics } from '../test/haptics';

jest.mock('../api/endpoints', () => ({
  categoriesApi: { options: jest.fn(), create: jest.fn(), update: jest.fn() },
}));

const api = categoriesApi as jest.Mocked<typeof categoriesApi>;

function renderSheet(props: React.ComponentProps<typeof CategoryEditSheet>) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <CategoryEditSheet {...props} />
    </QueryClientProvider>
  );
}

const OPTIONS = {
  icons: [{ token: 'tag', label: 'Tag' }, { token: 'home', label: 'Home' }],
  colors: [{ token: 'gray', label: '#6b7280' }, { token: 'blue', label: '#2563eb' }],
};

const onClose = jest.fn();
const onSaved = jest.fn();

async function settle() {
  await act(async () => {});
}

beforeEach(() => {
  onClose.mockReset();
  onSaved.mockReset();
  api.options.mockReset().mockResolvedValue(OPTIONS);
  api.create.mockReset();
  api.update.mockReset();
});

describe('CategoryEditSheet — create mode', () => {
  it('creates with the typed name and the default icon/color when nothing else is picked', async () => {
    const saved: CategoryOption = { id: 'c-new', name: 'Subscriptions', isSystem: false, icon: 'tag', color: 'gray' };
    api.create.mockResolvedValue(saved);
    renderSheet({ mode: 'create', initialName: 'Subscriptions', onClose, onSaved });
    await settle();

    fireEvent.press(screen.getByRole('button', { name: /^Save$/ }));
    await settle();

    await waitFor(() => expect(api.create).toHaveBeenCalledWith('Subscriptions', 'tag', 'gray'));
    expect(onSaved).toHaveBeenCalledWith(saved);
    expectHaptics({ success: 1 });
  });

  it('creates with a picked icon and color', async () => {
    const saved: CategoryOption = { id: 'c-new', name: 'Subscriptions', isSystem: false, icon: 'home', color: 'blue' };
    api.create.mockResolvedValue(saved);
    renderSheet({ mode: 'create', initialName: 'Subscriptions', onClose, onSaved });
    await settle();

    // categoriesApi.options() resolves asynchronously -- the icon/color grids start empty and
    // only populate once that query settles, so these need to be waited for, not read synchronously.
    fireEvent.press(await screen.findByLabelText('Home'));
    fireEvent.press(await screen.findByLabelText('blue'));
    fireEvent.press(screen.getByRole('button', { name: /^Save$/ }));
    await settle();

    await waitFor(() => expect(api.create).toHaveBeenCalledWith('Subscriptions', 'home', 'blue'));
  });

  it.each(['blue', 'Home'])('gives %s a full-size tap area', async (label) => {
    renderSheet({ mode: 'create', initialName: 'Subscriptions', onClose, onSaved });
    const { width, height } = StyleSheet.flatten((await screen.findByLabelText(label)).props.style);
    const slop = (await screen.findByLabelText(label)).props.hitSlop ?? 0;
    expect(width + 2 * slop).toBeGreaterThanOrEqual(44);
    expect(height + 2 * slop).toBeGreaterThanOrEqual(44);
  });

  it('ticks only when the icon or the colour changes', async () => {
    renderSheet({ mode: 'create', initialName: 'Subscriptions', onClose, onSaved });
    await settle();
    fireEvent.press(await screen.findByLabelText('Tag'));
    fireEvent.press(await screen.findByLabelText('gray'));
    expectHaptics({});
    fireEvent.press(screen.getByLabelText('Home'));
    expectHaptics({ selection: 1 });
    fireEvent.press(screen.getByLabelText('blue'));
    expectHaptics({ selection: 2 });
  });

  it('disables Save for a blank (whitespace-only) name', async () => {
    renderSheet({ mode: 'create', initialName: '  ', onClose, onSaved });
    await settle();

    expect(
      screen.getByRole('button', { name: /^Save$/ }).props.accessibilityState.disabled
    ).toBe(true);
    expect(api.create).not.toHaveBeenCalled();
  });

  it('shows an error and does not close when the create request fails', async () => {
    api.create.mockRejectedValue(
      Object.assign(new Error('bad'), { isAxiosError: true, response: { status: 409, data: { message: 'A category with this name already exists.' } } })
    );
    renderSheet({ mode: 'create', initialName: 'Food', onClose, onSaved });
    await settle();

    fireEvent.press(screen.getByRole('button', { name: /^Save$/ }));
    await settle();

    expect(await screen.findByText('A category with this name already exists.')).toBeTruthy();
    expect(onSaved).not.toHaveBeenCalled();
    expectHaptics({ error: 1 });
  });
});

describe('CategoryEditSheet — icons that share a drawing', () => {
  const PETS = {
    ...OPTIONS,
    icons: [{ token: 'tag', label: 'Tag' }, { token: 'paw-print', label: 'Pets' }, { token: 'dog', label: 'Dog' }, { token: 'cat', label: 'Cat' }],
  };

  it('offers one of them', async () => {
    api.options.mockResolvedValue(PETS);
    renderSheet({ mode: 'create', initialName: 'Vet', onClose, onSaved });
    await settle();
    expect(await screen.findByLabelText('Pets')).toBeTruthy();
    expect(screen.queryByLabelText('Dog')).toBeNull();
    expect(screen.queryByLabelText('Cat')).toBeNull();
  });

  it('offers the one the drawing shows, so the web draws what was picked', async () => {
    api.options.mockResolvedValue({
      ...OPTIONS,
      icons: [
        { token: 'cookie', label: 'Cookie' }, { token: 'sandwich', label: 'Sandwich' },
        { token: 'washing-machine', label: 'Washing machine' }, { token: 'shirt', label: 'Shirt' },
      ],
    });
    renderSheet({ mode: 'create', initialName: 'Clothes', onClose, onSaved });
    await settle();
    expect(await screen.findByLabelText('Shirt')).toBeTruthy();
    expect(screen.getByLabelText('Sandwich')).toBeTruthy();
    expect(screen.queryByLabelText('Washing machine')).toBeNull();
    expect(screen.queryByLabelText('Cookie')).toBeNull();
  });

  it('gives every colour an edge, as slate and navy are close to the dark sheet', async () => {
    renderSheet({ mode: 'create', initialName: 'Vet', onClose, onSaved });
    await settle();
    const dot = StyleSheet.flatten((await screen.findByTestId('color-blue')).props.style);
    expect(dot.borderWidth).toBeGreaterThan(0);
  });

  it('keeps the one the category has', async () => {
    api.options.mockResolvedValue(PETS);
    const cat: CategoryOption = { id: 'c-3', name: 'Cat food', isSystem: false, icon: 'cat', color: 'gray' };
    renderSheet({ mode: 'edit', initialName: cat.name, category: cat, onClose, onSaved });
    await settle();
    expect((await screen.findByLabelText('Cat')).props.accessibilityState.selected).toBe(true);
    expect(screen.queryByLabelText('Pets')).toBeNull();
  });
});

describe('CategoryEditSheet — edit mode', () => {
  const existing: CategoryOption = { id: 'c-1', name: 'Groceries', isSystem: false, icon: 'home', color: 'blue' };

  it('seeds the form from the existing category and PATCHes its id', async () => {
    const saved: CategoryOption = { ...existing, name: 'Groceries & Home' };
    api.update.mockResolvedValue(saved);
    renderSheet({ mode: 'edit', initialName: existing.name, category: existing, onClose, onSaved });
    await settle();

    expect(screen.getByLabelText('Name').props.value).toBe('Groceries');
    // Seeded icon/color stay selected without the user touching either picker -- waited for the
    // same reason as the create-mode test above (categoriesApi.options() is async).
    expect((await screen.findByLabelText('Home')).props.accessibilityState.selected).toBe(true);
    expect(screen.getByLabelText('blue').props.accessibilityState.selected).toBe(true);

    fireEvent.changeText(screen.getByLabelText('Name'), 'Groceries & Home');
    fireEvent.press(screen.getByRole('button', { name: /^Save$/ }));
    await settle();

    await waitFor(() =>
      expect(api.update).toHaveBeenCalledWith('c-1', { name: 'Groceries & Home', icon: 'home', color: 'blue' })
    );
    expect(onSaved).toHaveBeenCalledWith(saved);
    expectHaptics({ success: 1 });
  });

  it('shows why Fynora created this category', async () => {
    const aiCreated: CategoryOption = {
      id: 'c-2', name: 'Pet Care', isSystem: false, icon: 'tag', color: 'gray',
      aiCreationReason: 'Pet supplies retailer, no existing match',
    };
    renderSheet({ mode: 'edit', initialName: aiCreated.name, category: aiCreated, onClose, onSaved });
    await settle();

    expect(screen.getByText(/pet supplies retailer/i)).toBeTruthy();
  });

  it('does not show a Fynora banner for a manually-created category', async () => {
    renderSheet({ mode: 'edit', initialName: existing.name, category: existing, onClose, onSaved });
    await settle();

    expect(screen.queryByText(/created by fynora/i)).toBeNull();
  });
});
