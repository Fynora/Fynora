import { render, screen } from '@testing-library/react-native';
import { TourCard } from './TourCard';
import { TOUR_STEPS } from './tourSteps';
import { light } from '../theme/palette';

// Liquid Glass on: the iOS path where the glass let the screen behind read through the card, even
// with a solid fill on its inner layer.
jest.mock('expo-glass-effect', () => {
  const { View } = require('react-native');
  return {
    GlassView: (props: object) => <View {...props} testID="glass-view" />,
    GlassContainer: View,
    isLiquidGlassAvailable: () => true,
    isGlassEffectAPIAvailable: () => true,
  };
});
jest.mock('../lib/useReduceTransparency', () => ({ useReduceTransparency: () => false }));

it('is a solid card, never native glass, so the app behind it never reads through the words', () => {
  render(
    <TourCard
      step={TOUR_STEPS[1]}
      index={1}
      count={TOUR_STEPS.length}
      direction={1}
      error={null}
      maxHeight={600}
      onNext={jest.fn()}
      onBack={jest.fn()}
      onSkip={jest.fn()}
      onAction={jest.fn()}
    />,
  );
  expect(screen.getByTestId('tour-card')).toHaveStyle({ backgroundColor: light.card });
  expect(screen.queryByTestId('glass-view')).toBeNull();
});
