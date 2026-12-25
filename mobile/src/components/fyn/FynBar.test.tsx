import { fireEvent, render, screen } from '@testing-library/react-native';
import { FynBar } from './FynBar';

let mockCount = 0;
jest.mock('../../lib/useInsightsLookAtCount', () => ({ useInsightsLookAtCount: () => mockCount }));

it.each([
  [0, 'Your spending, budgets and balances'], [1, '1 thing to check'], [4, '4 things to check'],
])('with %i to check says "%s"', (count, words) => {
  mockCount = count;
  const onPress = jest.fn();
  render(<FynBar onPress={onPress} />);
  expect(screen.getByText(words)).toBeOnTheScreen();
  fireEvent.press(screen.getByRole('button', { name: `Ask Fyn. ${words}` }));
  expect(onPress).toHaveBeenCalledTimes(1);
});
