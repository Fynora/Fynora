import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, BackHandler, Platform, View } from 'react-native';
import { TourOverlay } from './TourOverlay';
import { TourTargetProvider, useRegisterTourTarget, useReportTourTargetMoved } from './TourTargetRegistry';
import { TOUR_STEPS } from './tourSteps';
import { expectHaptics } from '../test/haptics';
import MockNativeMethods from '@react-native/jest-preset/jest/MockNativeMethods';
import type { Rect } from './tourGeometry';

// The rect the overlay hands the ring, read from the props it is given (the ring's own drawing is
// animated, and TourSpotlight.test.tsx covers it).
let lastRing: Rect | null = null;
jest.mock('./TourSpotlight', () => ({
  TourSpotlight: ({ rect }: { rect: Rect | null }) => {
    lastRing = rect;
    const { View: MockView } = require('react-native');
    return rect ? <MockView testID="tour-spotlight" /> : null;
  },
}));
const ringFrame = () => lastRing;

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));

type Measure = (cb: (x: number, y: number, w: number, h: number) => void) => void;

/** A stand-in tour target with a measureInWindow of the test's choosing. */
function Target({ tourKey, measure }: { tourKey: string; measure: Measure }) {
  const register = useRegisterTourTarget(tourKey);
  return <View ref={(node) => register(node ? ({ measureInWindow: measure } as never) : null)} />;
}

function renderTour(props: Partial<React.ComponentProps<typeof TourOverlay>> = {}, targets: React.ReactNode = null) {
  const handlers = {
    navigateToTab: jest.fn(),
    onFinish: jest.fn(),
    onSkip: jest.fn(),
    onAddStatement: jest.fn(() => Promise.resolve(true)),
    ...props,
  };
  render(
    <TourTargetProvider>
      {targets}
      <TourOverlay steps={TOUR_STEPS} {...handlers} />
    </TourTargetProvider>,
  );
  return handlers;
}

beforeEach(() => { lastRing = null; });

const title = (n: number) => screen.getByLabelText(new RegExp(`^Step ${n} of 5\\.`));

describe('TourOverlay', () => {
  // Claiming every touch on the overlay stopped the card's words from scrolling (large text).
  it("leaves touches to the card, so a long step's words can scroll", () => {
    renderTour();
    expect(screen.getByTestId('tour-overlay-root').props.onStartShouldSetResponder).toBeUndefined();
  });

  it('shows step 1 of 5 and moves on with Next', () => {
    renderTour();
    expect(title(1)).toHaveAccessibleName('Step 1 of 5. Your money at a glance');
    fireEvent.press(screen.getByText('Next'));
    expect(title(2)).toHaveAccessibleName('Step 2 of 5. Add your first statement');
  });

  it("opens each step's tab", () => {
    const { navigateToTab } = renderTour();
    expect(navigateToTab).toHaveBeenLastCalledWith('Home');
    fireEvent.press(screen.getByText('Next'));
    fireEvent.press(screen.getByText('Next'));
    expect(navigateToTab).toHaveBeenLastCalledWith('Transactions');
  });

  it('has no Back on step 1 and goes back from step 2', () => {
    renderTour();
    expect(screen.queryByLabelText('Back')).toBeNull();
    fireEvent.press(screen.getByText('Next'));
    fireEvent.press(screen.getByLabelText('Back'));
    expect(title(1)).toBeTruthy();
  });

  it('says Done on the last step and finishes once', () => {
    const { onFinish } = renderTour();
    for (let i = 0; i < 4; i += 1) fireEvent.press(screen.getByText('Next'));
    expect(screen.getByText('Done')).toBeTruthy();
    expect(screen.getByText('Plan ahead')).toBeTruthy();
    fireEvent.press(screen.getByText('Done'));
    fireEvent.press(screen.getByText('Done'));
    expect(onFinish).toHaveBeenCalledTimes(1);
    expectHaptics({ selection: 4, success: 1 });
  });

  it('Skip tour calls onSkip once, from any step', () => {
    const { onSkip, onFinish } = renderTour();
    for (let i = 0; i < 4; i += 1) fireEvent.press(screen.getByText('Next'));
    fireEvent.press(screen.getByText('Skip tour'));
    fireEvent.press(screen.getByText('Skip tour'));
    fireEvent.press(screen.getByText('Done'));
    expect(onSkip).toHaveBeenCalledTimes(1);
    expect(onFinish).not.toHaveBeenCalled();
  });

  it('Android back skips the tour, and stops listening once the tour closes', () => {
    const remove = jest.fn();
    let handler: (() => boolean) | undefined;
    const spy = jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_e, h) => {
      handler = h as () => boolean;
      return { remove };
    });
    const { onSkip } = renderTour();
    expect(handler?.()).toBe(true);
    expect(onSkip).toHaveBeenCalledTimes(1);
    screen.unmount();
    expect(remove).toHaveBeenCalled();
    spy.mockRestore();
  });

  it('moves one step per burst of taps', () => {
    renderTour();
    act(() => {
      fireEvent.press(screen.getByText('Next'));
      fireEvent.press(screen.getByText('Next'));
    });
    expect(title(2)).toBeTruthy();
    act(() => {
      fireEvent.press(screen.getByLabelText('Back'));
      fireEvent.press(screen.getByLabelText('Back'));
    });
    expect(title(1)).toBeTruthy();
  });

  it('never goes past the last step on fast taps', () => {
    const { onFinish } = renderTour();
    for (let i = 0; i < 4; i += 1) fireEvent.press(screen.getByText('Next'));
    act(() => {
      fireEvent.press(screen.getByText('Done'));
      fireEvent.press(screen.getByText('Done'));
    });
    expect(onFinish).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Plan ahead')).toBeTruthy();
  });

  it('announces each step to screen readers on iOS', () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
    const os = Platform.OS;
    Platform.OS = 'ios';
    try {
      renderTour();
      fireEvent.press(screen.getByText('Next'));
      expect(announce).toHaveBeenLastCalledWith('Step 2 of 5. Add your first statement');
    } finally {
      Platform.OS = os;
      announce.mockRestore();
    }
  });

  describe('"Add a statement"', () => {
    it('is on the statement step only, and is the main button there', () => {
      renderTour();
      expect(screen.queryByText('Add a statement')).toBeNull();
      fireEvent.press(screen.getByText('Next'));
      expect(screen.getByText('Add a statement')).toBeTruthy();
      expect(screen.getByText('Next')).toBeTruthy();
      fireEvent.press(screen.getByText('Next'));
      expect(screen.queryByText('Add a statement')).toBeNull();
    });

    it('asks once, however fast it is tapped, and the tour is then over', async () => {
      const { onAddStatement, onSkip } = renderTour();
      fireEvent.press(screen.getByText('Next'));
      await act(async () => {
        fireEvent.press(screen.getByText('Add a statement'));
        fireEvent.press(screen.getByText('Add a statement'));
      });
      expect(onAddStatement).toHaveBeenCalledTimes(1);
      fireEvent.press(screen.getByText('Skip tour'));
      expect(onSkip).not.toHaveBeenCalled();
    });

    it('stays, shows the error, and can be tried again when saving fails', async () => {
      const onAddStatement = jest.fn(() => Promise.resolve(false));
      renderTour({ onAddStatement, error: "We couldn't save that. Please try again." });
      fireEvent.press(screen.getByText('Next'));
      await act(async () => { fireEvent.press(screen.getByText('Add a statement')); });
      expect(screen.getByRole('alert')).toHaveTextContent("We couldn't save that. Please try again.");
      await act(async () => { fireEvent.press(screen.getByText('Add a statement')); });
      expect(onAddStatement).toHaveBeenCalledTimes(2);
    });

    // The error stayed on every later step, under words it had nothing to do with.
    it('shows the error only on its own step, after a failed attempt, and drops it on moving on', async () => {
      const onAddStatement = jest.fn(() => Promise.resolve(false));
      renderTour({ onAddStatement, error: "We couldn't save that. Please try again." });
      expect(screen.queryByRole('alert')).toBeNull();
      fireEvent.press(screen.getByText('Next'));
      expect(screen.queryByRole('alert')).toBeNull();
      await act(async () => { fireEvent.press(screen.getByText('Add a statement')); });
      expect(screen.getByRole('alert')).toBeTruthy();
      fireEvent.press(screen.getByText('Next'));
      expect(title(3)).toBeTruthy();
      expect(screen.queryByRole('alert')).toBeNull();
      fireEvent.press(screen.getByLabelText('Back'));
      expect(title(2)).toBeTruthy();
      expect(screen.queryByRole('alert')).toBeNull();
    });

    // Skipping while the save was out showed the last setup screen, then jumped to Import from
    // under it when the save landed.
    it('holds Skip, Back and Android back while the save is out, and shows it is working', async () => {
      let settle: (done: boolean) => void = () => {};
      let handler: (() => boolean) | undefined;
      const spy = jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_e, h) => {
        handler = h as () => boolean;
        return { remove: jest.fn() };
      });
      const onAddStatement = jest.fn(() => new Promise<boolean>((r) => { settle = r; }));
      const { onSkip } = renderTour({ onAddStatement });
      fireEvent.press(screen.getByText('Next'));
      await act(async () => { fireEvent.press(screen.getByText('Add a statement')); });
      expect(screen.getByTestId('tour-action')).toBeBusy();
      fireEvent.press(screen.getByText('Skip tour'));
      expect(handler?.()).toBe(true);
      fireEvent.press(screen.getByLabelText('Back'));
      expect(onSkip).not.toHaveBeenCalled();
      expect(title(2)).toBeTruthy();
      // It failed: everything works again.
      await act(async () => { settle(false); });
      expect(screen.getByTestId('tour-action')).not.toBeBusy();
      fireEvent.press(screen.getByText('Skip tour'));
      expect(onSkip).toHaveBeenCalledTimes(1);
      spy.mockRestore();
    });

    it('gets out of the way again when the save throws instead of answering', async () => {
      const onAddStatement = jest.fn(() => Promise.reject(new Error('boom')));
      const { onSkip } = renderTour({ onAddStatement });
      fireEvent.press(screen.getByText('Next'));
      await act(async () => { fireEvent.press(screen.getByText('Add a statement')); });
      fireEvent.press(screen.getByText('Skip tour'));
      expect(onSkip).toHaveBeenCalledTimes(1);
    });
  });

  describe('the ring', () => {
    // Every host view in Jest shares React Native's stub, which never calls back. Here it measures
    // the overlay's own root as starting below a 47 pt status bar; the targets measure themselves.
    beforeEach(() => {
      jest.mocked(MockNativeMethods.measureInWindow).mockImplementation(
        ((cb: (x: number, y: number, w: number, h: number) => void) => cb(0, 47, 390, 797)) as never);
    });
    afterEach(() => jest.mocked(MockNativeMethods.measureInWindow).mockReset());

    it("goes round the step's target, relative to the overlay", async () => {
      renderTour({}, <Target tourKey="home" measure={(cb) => cb(100, 800, 40, 40)} />);
      await act(async () => {});
      expect(ringFrame()).toEqual({ x: 94, y: 747, width: 52, height: 52 });
    });

    it('glides to the next target on Next', async () => {
      renderTour({}, (
        <>
          <Target tourKey="home" measure={(cb) => cb(100, 800, 40, 40)} />
          <Target tourKey="import" measure={(cb) => cb(172, 790, 46, 46)} />
        </>
      ));
      await act(async () => {});
      fireEvent.press(screen.getByText('Next'));
      await act(async () => {});
      expect(screen.getByTestId('tour-spotlight')).toBeTruthy();
      expect(lastRing).toEqual({ x: 166, y: 737, width: 58, height: 58 });
    });

    // The open tab starts to grow only when its page is ready, which took 2.7 s for Insights on a busy Mac.
    it('follows the open tab as it grows, however late that is, and stops with the tour', async () => {
      let at: [number, number] = [160, 44];
      const measure = jest.fn<void, Parameters<Measure>>((cb) => cb(at[0], 800, at[1], 40));
      let grew = () => undefined as void;
      const Tab = () => {
        grew = useReportTourTargetMoved()!;
        return <Target tourKey="home" measure={measure} />;
      };
      renderTour({}, <Tab />);
      await act(async () => {});
      expect(ringFrame()).toEqual({ x: 154, y: 747, width: 56, height: 52 });
      at = [130, 74];
      await act(async () => grew());
      expect(ringFrame()).toEqual({ x: 124, y: 747, width: 86, height: 52 });
      at = [100, 104];
      await act(async () => grew());
      expect(ringFrame()).toEqual({ x: 94, y: 747, width: 116, height: 52 });

      screen.unmount();
      measure.mockClear();
      grew();
      expect(measure).not.toHaveBeenCalled();
    });

    it('shows the card without a ring when the target is missing', async () => {
      renderTour();
      await act(async () => {});
      expect(screen.queryByTestId('tour-spotlight')).toBeNull();
      fireEvent.press(screen.getByText('Next'));
      expect(title(2)).toBeTruthy();
    });

    it('drops a measurement that arrives after the step changed', async () => {
      let late: ((x: number, y: number, w: number, h: number) => void) | undefined;
      renderTour({}, (
        <>
          <Target tourKey="home" measure={(cb) => { late = cb; }} />
          <Target tourKey="import" measure={(cb) => cb(180, 790, 46, 46)} />
        </>
      ));
      fireEvent.press(screen.getByText('Next'));
      await act(async () => {});
      expect(lastRing).toEqual({ x: 174, y: 737, width: 58, height: 58 });
      await act(async () => { late?.(10, 10, 40, 40); });
      expect(lastRing).toEqual({ x: 174, y: 737, width: 58, height: 58 });
    });
  });
});
