import { fireEvent, render, screen } from '@testing-library/react-native';
import { QuickActionSheet } from './QuickActionSheet';
import { ThemeProvider } from '../../theme';

describe('QuickActionSheet', () => {
  it('renders nothing when not visible', () => {
    const { queryByText } = render(
      <ThemeProvider>
        <QuickActionSheet visible={false} onClose={jest.fn()} onImportStatement={jest.fn()} onAddTransaction={jest.fn()} onAddGoal={jest.fn()} />
      </ThemeProvider>
    );
    expect(queryByText('Import statement')).toBeNull();
  });

  it('fires the right callback per row and closes', () => {
    const onImportStatement = jest.fn();
    const onClose = jest.fn();
    render(
      <ThemeProvider>
        <QuickActionSheet visible onClose={onClose} onImportStatement={onImportStatement} onAddTransaction={jest.fn()} onAddGoal={jest.fn()} />
      </ThemeProvider>
    );

    fireEvent.press(screen.getByText('Import statement'));
    expect(onImportStatement).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it('offers Ask Fyn only when it is given a way to open it', () => {
    const onAskFyn = jest.fn();
    const sheet = (ask?: () => void) => (
      <ThemeProvider>
        <QuickActionSheet visible onClose={jest.fn()} onImportStatement={jest.fn()} onAddTransaction={jest.fn()} onAddGoal={jest.fn()} onAskFyn={ask} />
      </ThemeProvider>
    );
    const { rerender } = render(sheet());
    expect(screen.queryByText('Ask Fyn')).toBeNull();
    rerender(sheet(onAskFyn));
    fireEvent.press(screen.getByText('Ask Fyn'));
    expect(onAskFyn).toHaveBeenCalledTimes(1);
  });
});
