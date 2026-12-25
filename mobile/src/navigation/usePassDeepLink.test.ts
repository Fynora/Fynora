import { act, renderHook } from '@testing-library/react-native';
import { Linking } from 'react-native';
import { resetLaunchUrlGuards } from '../lib/appLinks';
import { parsePassDeepLink, usePassDeepLink } from './usePassDeepLink';

const LINK = 'https://app.fynora.net/pass?c=K7MPXRT4WD';
const initialUrl = jest.spyOn(Linking, 'getInitialURL');
let arrive: (url: string) => void = () => {};
type State = { signedIn: boolean; ready: boolean };
const SIGNED_OUT: State = { signedIn: false, ready: false };
const HALF_WAY: State = { signedIn: true, ready: false };
const IN_APP: State = { signedIn: true, ready: true };
const IN_AUTH = ['Pass', { passCode: 'K7MPXRT4WD' }];
const IN_MORE = ['More', { screen: 'Pass', params: { passCode: 'K7MPXRT4WD' }, initial: false }];

beforeEach(() => {
  resetLaunchUrlGuards();
  initialUrl.mockReset().mockResolvedValue(null);
  jest.spyOn(Linking, 'addEventListener').mockImplementation((_e, listener) => {
    arrive = (url) => act(() => (listener as (e: { url: string }) => void)({ url }));
    return { remove: jest.fn() } as never;
  });
});

function start(state: State, isReady = () => true) {
  const ref = { current: {}, isReady, navigate: jest.fn() };
  const view = renderHook((s: State) => usePassDeepLink(ref as never, s.ready, s.signedIn), { initialProps: state });
  return { ...view, navigate: ref.navigate };
}

describe('parsePassDeepLink', () => {
  it('reads the code however it was typed, and calls anything else no code', () => {
    expect(parsePassDeepLink(LINK)).toBe('K7MPXRT4WD');
    expect(parsePassDeepLink('https://app.fynora.net/pass?c=k7mpx-rt4wd&utm_source=x')).toBe('K7MPXRT4WD');
    expect(parsePassDeepLink('https://app.fynora.net/pass')).toBe('');
    expect(parsePassDeepLink('https://app.fynora.net/pass?c=../../x')).toBe('');
  });
  it('leaves every other link alone', () => {
    for (const url of ['https://app.fynora.net/register?ref=ABCD1234', 'https://app.fynora.net/password', 'https://example.com/pass?c=K7MPXRT4WD']) {
      expect(parsePassDeepLink(url)).toBeNull();
    }
  });
});

describe('usePassDeepLink', () => {
  it('opens over the sign-in screens for someone signed out', () => {
    const { navigate } = start(SIGNED_OUT);
    arrive(LINK);
    expect(navigate).toHaveBeenCalledWith(...IN_AUTH);
  });

  it('opens over More for someone signed in, once', () => {
    const { navigate, rerender } = start(IN_APP);
    arrive(LINK);
    expect(navigate).toHaveBeenCalledWith(...IN_MORE);
    rerender(HALF_WAY); rerender(IN_APP);
    expect(navigate).toHaveBeenCalledTimes(1);
  });

  it('waits for someone half way through sign-up or setup', () => {
    const { navigate, rerender } = start(HALF_WAY);
    arrive(LINK);
    expect(navigate).not.toHaveBeenCalled();
    rerender(IN_APP);
    expect(navigate).toHaveBeenCalledWith(...IN_MORE);
  });

  it('opens from a cold start, when the session is restored after the link arrives', async () => {
    initialUrl.mockResolvedValue(LINK);
    let mounted = false;
    const { navigate, rerender, result } = start(SIGNED_OUT, () => mounted);
    await act(async () => {});
    expect(navigate).not.toHaveBeenCalled();
    rerender(IN_APP);
    mounted = true;
    act(() => result.current.onNavigationReady());
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenCalledWith(...IN_MORE);
  });

  it('is dropped by a real sign-out, so it does not open for the next person', () => {
    const { navigate, rerender } = start(HALF_WAY);
    arrive(LINK);
    rerender(SIGNED_OUT);
    expect(navigate).not.toHaveBeenCalled();
  });
});
