import { render, screen, fireEvent } from '@testing-library/react-native';
import { WelcomeScreen } from './WelcomeScreen';

// True when the element sits inside a scroll view: the host ScrollView in tests is RCTScrollView.
function insideScrollView(el: ReturnType<typeof screen.getByText>): boolean {
  for (let n: typeof el | null = el; n; n = n.parent) if (String(n.type) === 'RCTScrollView') return true;
  return false;
}

describe('WelcomeScreen', () => {
  // At the largest text sizes the words fill the screen, and "Start Setup" was unreachable.
  it('scrolls, so its buttons can always be reached at large text sizes', () => {
    render(<WelcomeScreen onStart={jest.fn()} onSkip={jest.fn()} />);
    expect(insideScrollView(screen.getByText('Start Setup'))).toBe(true);
    expect(insideScrollView(screen.getByText('Skip for Now'))).toBe(true);
  });

  it('calls onStart when Start Setup is pressed', () => {
    const onStart = jest.fn();
    render(<WelcomeScreen onStart={onStart} onSkip={jest.fn()} />);
    fireEvent.press(screen.getByText('Start Setup'));
    expect(onStart).toHaveBeenCalled();
  });

  it('calls onSkip when Skip for Now is pressed', () => {
    const onSkip = jest.fn();
    render(<WelcomeScreen onStart={jest.fn()} onSkip={onSkip} />);
    fireEvent.press(screen.getByText('Skip for Now'));
    expect(onSkip).toHaveBeenCalled();
  });

  it('shows the error message when passed one', () => {
    render(<WelcomeScreen onStart={jest.fn()} onSkip={jest.fn()} error="Something went wrong." />);
    expect(screen.getByText('Something went wrong.')).toBeTruthy();
  });

  it('shows no error text when error is not passed', () => {
    render(<WelcomeScreen onStart={jest.fn()} onSkip={jest.fn()} />);
    expect(screen.queryByText(/went wrong/i)).toBeNull();
  });
});
