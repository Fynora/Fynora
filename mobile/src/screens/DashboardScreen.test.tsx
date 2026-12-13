import { render, screen } from '@testing-library/react-native';
import { useMoneyFlowDashboard } from '../lib/dashboardSwitch';
import { DashboardScreen } from './DashboardScreen';

jest.mock('../lib/dashboardSwitch', () => ({ useMoneyFlowDashboard: jest.fn() }));
jest.mock('./MoneyFlowScreen', () => {
  const { Text } = jest.requireActual('react-native');
  return { MoneyFlowScreen: () => <Text>new page</Text> };
});
jest.mock('./ClassicDashboardScreen', () => {
  const { Text } = jest.requireActual('react-native');
  return { ClassicDashboardScreen: () => <Text>classic page</Text> };
});

const which = useMoneyFlowDashboard as jest.Mock;

it('shows the dashboard the switch names, and only that one', () => {
  which.mockReturnValue('new');
  const { rerender } = render(<DashboardScreen />);
  expect(screen.getByText('new page')).toBeOnTheScreen();
  which.mockReturnValue('classic');
  rerender(<DashboardScreen />);
  expect(screen.getByText('classic page')).toBeOnTheScreen();
  expect(screen.queryByText('new page')).toBeNull();
});

it('shows grey shapes and neither page while it waits', () => {
  which.mockReturnValue('waiting');
  render(<DashboardScreen />);
  expect(screen.getByTestId('dashboard-waiting')).toBeOnTheScreen();
  expect(screen.queryByText(/page/)).toBeNull();
});
