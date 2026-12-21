import { fireEvent, render, screen } from '@testing-library/react-native';
import { Button } from './Button';
import { ThemeProvider } from '../theme';

// The secondary variant exists so AuthEntry's Continue can sit beneath Google/Apple without
// competing with them. Its fill is near the card colour, so the border is what draws the edge.
describe('Button variants', () => {
  it('primary keeps the dark fill and light label', () => {
    render(<ThemeProvider><Button label="Go" onPress={() => {}} testID="b" /></ThemeProvider>);
    expect(screen.getByTestId('b')).toHaveStyle({ backgroundColor: '#262A33' });
    expect(screen.getByText('Go')).toHaveStyle({ color: '#FFFFFF' });
  });

  it('secondary is the tonal fill with an ink label and a visible ink-alpha border', () => {
    render(<ThemeProvider><Button label="Continue" variant="secondary" onPress={() => {}} testID="b" /></ThemeProvider>);
    expect(screen.getByTestId('b')).toHaveStyle({
      backgroundColor: '#F4F1EC',
      borderWidth: 1,
      borderColor: 'rgba(15,23,42,0.5)',
      minHeight: 48,
    });
    expect(screen.getByText('Continue')).toHaveStyle({ color: '#0F172A' });
  });

  it('secondary darkens to the border tone while pressed, primary to primaryDark', () => {
    // Pressable's pressed flag is set by the responder system, not by fireEvent('pressIn'), so the
    // touch is delivered as a responder grant (release is deferred by Pressable's minimum press
    // duration, so only the down state is asserted).
    const grant = () => ({ persist: () => {}, nativeEvent: { touches: [], changedTouches: [], pageX: 1, pageY: 1, locationX: 1, locationY: 1, timestamp: Date.now(), identifier: 1, target: 1 } });
    render(<ThemeProvider><Button label="Continue" variant="secondary" onPress={() => {}} testID="s" /><Button label="Go" onPress={() => {}} testID="p" /></ThemeProvider>);
    expect(screen.getByTestId('s')).toHaveStyle({ backgroundColor: '#F4F1EC' });
    fireEvent(screen.getByTestId('s'), 'responderGrant', grant());
    expect(screen.getByTestId('s')).toHaveStyle({ backgroundColor: '#E6EAF2' });
    expect(screen.getByTestId('p')).toHaveStyle({ backgroundColor: '#262A33' });
    fireEvent(screen.getByTestId('p'), 'responderGrant', grant());
    expect(screen.getByTestId('p')).toHaveStyle({ backgroundColor: '#15171C' });
  });

  // In a row, or aligned to one side, a button is only as wide as its content. Without side padding
  // the label touches the border and a short one ("Add") is narrower than the 44pt touch target.
  it.each(['primary', 'secondary'] as const)('%s keeps its label clear of its sides', (variant) => {
    render(<ThemeProvider><Button label="Add" variant={variant} onPress={() => {}} testID="b" /></ThemeProvider>);
    expect(screen.getByTestId('b')).toHaveStyle({ paddingHorizontal: 16, minWidth: 48 });
  });

  it('centres a label that wraps onto a second line', () => {
    render(<ThemeProvider><Button label="Save as someone new" onPress={() => {}} testID="b" /></ThemeProvider>);
    expect(screen.getByText('Save as someone new')).toHaveStyle({ textAlign: 'center' });
  });

  it('leaves the link variant without padding, so it still lines up with the text beside it', () => {
    render(<ThemeProvider><Button label="Close" variant="link" onPress={() => {}} testID="b" /></ThemeProvider>);
    expect(screen.getByTestId('b')).not.toHaveStyle({ paddingHorizontal: 16 });
  });

  // While loading, the label is swapped for a spinner; screen readers still need the button's name.
  it('keeps its name while loading, and link buttons report disabled and busy too', () => {
    render(
      <ThemeProvider>
        <Button label="Add a statement" onPress={() => {}} loading testID="p" />
        <Button label="Skip for Now" variant="link" onPress={() => {}} loading testID="l" />
      </ThemeProvider>,
    );
    expect(screen.getByRole('button', { name: 'Add a statement' })).toBeBusy();
    expect(screen.getByTestId('l')).toBeBusy();
    expect(screen.getByTestId('l')).toBeDisabled();
  });

  it('secondary reports disabled and busy the same way primary does', () => {
    render(<ThemeProvider><Button label="Continue" variant="secondary" onPress={() => {}} loading testID="b" /></ThemeProvider>);
    expect(screen.getByTestId('b')).toBeDisabled();
    expect(screen.getByTestId('b')).toBeBusy();
    expect(screen.queryByText('Continue')).toBeNull();
  });
});
