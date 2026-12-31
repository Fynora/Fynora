import { fireEvent, render, screen } from '@testing-library/react-native';
import { Keyboard, Platform } from 'react-native';
import { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { DateField } from './DateField';
import { AppCoveredProvider } from './AppModal';
import { ThemeProvider } from '../theme';

const open = DateTimePickerAndroid.open as jest.Mock;
const dismiss = DateTimePickerAndroid.dismiss as jest.Mock;
const originalOS = Platform.OS;

function tree(covered: boolean) {
  return (
    <ThemeProvider>
      <AppCoveredProvider value={covered}>
        <DateField label="Target date" value="2026-12-01" onChange={jest.fn()} />
      </AppCoveredProvider>
    </ThemeProvider>
  );
}

beforeEach(() => {
  open.mockReset();
  dismiss.mockReset();
  dismiss.mockResolvedValue(true);
  Platform.OS = 'android';
});
afterEach(() => {
  Platform.OS = originalOS;
});

// Android's picker is an imperative native dialog: it floats above the lock screen, and the only
// way to take it down is to ask.
describe('DateField on Android while the app locks', () => {
  it('closes an open picker when the app becomes covered', () => {
    const view = render(tree(false));
    fireEvent.press(screen.getByRole('button', { name: /Target date: .*Change/ }));
    expect(open).toHaveBeenCalledTimes(1);

    view.rerender(tree(true));

    expect(dismiss).toHaveBeenCalledWith('date');
  });

  it('does nothing when no picker is open', () => {
    const view = render(tree(false));

    view.rerender(tree(true));

    expect(dismiss).not.toHaveBeenCalled();
  });

  it('does not try to close a picker the user already closed', () => {
    const view = render(tree(false));
    fireEvent.press(screen.getByRole('button', { name: /Target date: .*Change/ }));
    const { onChange } = open.mock.calls[0][0];
    onChange({ type: 'dismissed' });

    view.rerender(tree(true));

    expect(dismiss).not.toHaveBeenCalled();
  });

  it('survives the native dismiss call failing', () => {
    dismiss.mockRejectedValue(new Error('no picker'));
    const view = render(tree(false));
    fireEvent.press(screen.getByRole('button', { name: /Target date: .*Change/ }));

    expect(() => view.rerender(tree(true))).not.toThrow();
  });
});

// A transaction's date stops at tomorrow, which is all the backend accepts (TXN_013).
describe('DateField maximumDate', () => {
  it('is passed to the Android picker', () => {
    const latest = new Date(2026, 9, 26);
    render(
      <ThemeProvider>
        <AppCoveredProvider value={false}>
          <DateField label="Date" value="2026-10-25" onChange={jest.fn()} maximumDate={latest} />
        </AppCoveredProvider>
      </ThemeProvider>,
    );
    fireEvent.press(screen.getByRole('button', { name: /Date: .*Change/ }));
    expect(open).toHaveBeenCalledWith(expect.objectContaining({ maximumDate: latest }));
  });
});

// A date that must always be set, such as the day a quick note is about.
describe('DateField Clear', () => {
  it('offers Clear, which sets no date', () => {
    const onChange = jest.fn();
    render(<ThemeProvider><DateField label="Target date" value="2026-12-01" onChange={onChange} /></ThemeProvider>);
    fireEvent.press(screen.getByRole('button', { name: 'Clear Target date' }));
    expect(onChange).toHaveBeenCalledWith(null);
  });

  it('offers no Clear when the date is required', () => {
    render(<ThemeProvider><DateField label="Date" value="2026-12-01" onChange={jest.fn()} required /></ThemeProvider>);
    expect(screen.getByRole('button', { name: /^Date: .*Change$/ })).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Clear Date' })).toBeNull();
  });
});

// iPhone's calendar opens in the page, under the field. A keyboard left up from the box above it
// (the amount's number pad has no key that puts it away) covered the calendar's lower weeks.
describe('DateField on iPhone with the keyboard up', () => {
  const field = () => (
    <ThemeProvider><DateField label="Date" value="2026-12-01" onChange={jest.fn()} required /></ThemeProvider>
  );
  let putAway: jest.SpyInstance;
  beforeEach(() => {
    Platform.OS = 'ios';
    putAway = jest.spyOn(Keyboard, 'dismiss').mockImplementation(() => {});
  });
  afterEach(() => putAway.mockRestore());

  it('puts the keyboard away when the calendar opens', () => {
    render(field());
    expect(putAway).not.toHaveBeenCalled();

    fireEvent.press(screen.getByRole('button', { name: /^Date: .*Change$/ }));

    expect(putAway).toHaveBeenCalledTimes(1);
  });

  it('leaves the keyboard alone when the calendar closes again', () => {
    render(field());
    fireEvent.press(screen.getByRole('button', { name: /^Date: .*Change$/ }));
    putAway.mockClear();

    fireEvent.press(screen.getByRole('button', { name: /^Date: .*Change$/ }));

    expect(putAway).not.toHaveBeenCalled();
  });

  it('leaves the keyboard alone on Android, where the picker is a dialog over everything', () => {
    Platform.OS = 'android';
    render(field());

    fireEvent.press(screen.getByRole('button', { name: /^Date: .*Change$/ }));

    expect(open).toHaveBeenCalledTimes(1);
    expect(putAway).not.toHaveBeenCalled();
  });
});
