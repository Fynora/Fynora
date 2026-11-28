import { fireEvent, render, screen } from '@testing-library/react-native';
import { WhoStep } from './WhoStep';
import { ThemeProvider } from '../theme';

jest.mock('../lib/useReduceTransparency', () => ({ useReduceTransparency: jest.fn(() => false) }));

function renderStep(value: Parameters<typeof WhoStep>[0]['value'], onPick = jest.fn()) {
  render(<ThemeProvider><WhoStep value={value} onPick={onPick} /></ThemeProvider>);
  return onPick;
}

describe('WhoStep', () => {
  it('asks who this is and offers Person, Shop, Bank and Not sure', () => {
    renderStep(undefined);
    expect(screen.getByText('Who is this?')).toBeOnTheScreen();
    for (const label of ['Person', 'Shop', 'Bank', 'Not sure']) {
      expect(screen.getByRole('button', { name: label })).toBeOnTheScreen();
    }
  });

  it('reports the type picked, and null for Not sure', () => {
    const onPick = renderStep(undefined);
    fireEvent.press(screen.getByRole('button', { name: 'Shop' }));
    fireEvent.press(screen.getByRole('button', { name: 'Bank' }));
    fireEvent.press(screen.getByRole('button', { name: 'Not sure' }));
    expect(onPick.mock.calls.map((c) => c[0])).toEqual(['BUSINESS', 'FINANCIAL_INSTITUTION', null]);
  });

  it('marks the picked answer as selected', () => {
    renderStep('PERSON');
    expect(screen.getByRole('button', { name: 'Person' })).toBeSelected();
    expect(screen.getByRole('button', { name: 'Shop' })).not.toBeSelected();
  });
});
