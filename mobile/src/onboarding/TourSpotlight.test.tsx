import { render, screen } from '@testing-library/react-native';
import { TourSpotlight } from './TourSpotlight';

describe('TourSpotlight', () => {
  it('draws nothing without a rect', () => {
    render(<TourSpotlight rect={null} />);
    expect(screen.queryByTestId('tour-spotlight', { includeHiddenElements: true })).toBeNull();
  });

  it('draws the ring at the rect, hidden from screen readers and from touches', () => {
    render(<TourSpotlight rect={{ x: 94, y: 747, width: 52, height: 52 }} />);
    const ring = screen.getByTestId('tour-spotlight', { includeHiddenElements: true });
    expect(ring).toHaveStyle({ width: 52, height: 52, borderRadius: 26, transform: [{ translateX: 94 }, { translateY: 747 }] });
    expect(ring.props.accessibilityElementsHidden).toBe(true);
    expect(ring.props.importantForAccessibility).toBe('no-hide-descendants');
    expect(ring.props.pointerEvents).toBe('none');
  });

  it('does not breathe under Jest', () => {
    expect(process.env.JEST_WORKER_ID).toBeDefined();
    // A repeating animation would keep the test runner's fake timers busy forever; this finishing
    // at all, with fake timers advanced, is the check.
    jest.useFakeTimers();
    render(<TourSpotlight rect={{ x: 0, y: 0, width: 10, height: 10 }} />);
    jest.advanceTimersByTime(5000);
    jest.useRealTimers();
  });
});
