import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import type { BankInfo } from '../types';
import { BankLogo } from './BankLogo';

const bank = (over: Partial<BankInfo> = {}): BankInfo => ({
  id: 'SAMPLE', officialName: 'Sample Savings Bank', shortName: 'Sample Savings', colorHex: '#123456', initials: 'SS',
  logoPath: '/banks/sample.svg', category: 'PRIVATE', websiteUrl: 'https://www.samplebank.example', ifscPrefix: null,
  supportedAccountTypes: [], ...over,
});

describe('BankLogo', () => {
  const token = process.env.EXPO_PUBLIC_LOGODEV_TOKEN;
  beforeEach(() => { process.env.EXPO_PUBLIC_LOGODEV_TOKEN = 'tok'; jest.useFakeTimers(); });
  afterEach(() => {
    jest.useRealTimers();
    if (token === undefined) delete process.env.EXPO_PUBLIC_LOGODEV_TOKEN;
    else process.env.EXPO_PUBLIC_LOGODEV_TOKEN = token;
  });
  const image = () => screen.getByLabelText('Sample Savings Bank');

  it("asks by the bank's web address only, never by its name", () => {
    render(<BankLogo bank={bank()} size={36} />);
    const { uri } = image().props.source;
    expect(uri).toMatch(/^https:\/\/img\.logo\.dev\/samplebank\.example\?token=tok&size=72&/);
    expect(uri.toLowerCase()).not.toContain('savings');
  });

  it("shows the bank's initials on its own colour when it has no address", () => {
    render(<BankLogo bank={bank({ websiteUrl: null })} />);
    expect(screen.getByText('SS')).toBeOnTheScreen();
    expect(image()).toHaveStyle({ backgroundColor: '#123456' });
  });

  it('asks for nothing when the bank was not recognised', () => {
    render(<BankLogo bank={bank({ id: 'OTHER', officialName: null, shortName: 'Other' })} />);
    expect(screen.getByText('SS')).toBeOnTheScreen();
  });

  it('shows the initials when the picture fails', () => {
    render(<BankLogo bank={bank()} />);
    fireEvent(image(), 'error');
    expect(screen.getByText('SS')).toBeOnTheScreen();
  });

  it('shows the initials when 1.5 seconds pass without a picture', () => {
    render(<BankLogo bank={bank()} />);
    act(() => jest.advanceTimersByTime(1499));
    expect(screen.queryByText('SS')).toBeNull();
    act(() => jest.advanceTimersByTime(1));
    expect(screen.getByText('SS')).toBeOnTheScreen();
  });

  it('keeps a picture that arrived in time', () => {
    render(<BankLogo bank={bank()} />);
    fireEvent(image(), 'load');
    act(() => jest.advanceTimersByTime(5000));
    expect(screen.queryByText('SS')).toBeNull();
  });

  it('is the same size in every state', () => {
    render(<BankLogo bank={bank()} size={36} />);
    const box = () => { const s = StyleSheet.flatten(image().props.style); return [s.width, s.height]; };
    expect(box()).toEqual([36, 36]);
    fireEvent(image(), 'error');
    expect(box()).toEqual([36, 36]);
  });

  it('shows a bank building, read by nobody, when the bank is not known', () => {
    render(<BankLogo bank={bank({ id: 'UNKNOWN', officialName: null, shortName: 'Bank', initials: '', websiteUrl: null })} size={36} />);
    expect(screen.getByTestId('bank-unknown', { includeHiddenElements: true })).toBeTruthy();
    expect(screen.queryByTestId('bank-unknown')).toBeNull();
    expect(screen.queryByLabelText('Bank')).toBeNull();
  });
});
