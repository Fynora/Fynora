import { act, renderHook } from '@testing-library/react-native';

// The real expo-screen-capture JavaScript with only its native side replaced: the bug lived in how
// its keys are shared, which a mocked package cannot show.
jest.unmock('expo-screen-capture');
jest.mock('expo-screen-capture/build/ExpoScreenCapture', () => ({
  __esModule: true,
  default: {
    preventScreenCapture: jest.fn(async () => {}),
    allowScreenCapture: jest.fn(async () => {}),
  },
}));

const native = jest.requireMock<{
  default: { preventScreenCapture: jest.Mock; allowScreenCapture: jest.Mock };
}>('expo-screen-capture/build/ExpoScreenCapture').default;

// setup.ts replaces this module with a jest.fn() for the screen tests.
const { usePreventScreenCapture } = jest.requireActual<typeof import('./screenCapture')>('./screenCapture');

describe('screenshot blocking across screens', () => {
  beforeEach(() => jest.clearAllMocks());

  it('stays on while another protected screen is still open', async () => {
    const people = renderHook(() => usePreventScreenCapture());
    const person = renderHook(() => usePreventScreenCapture());

    person.unmount();
    await act(async () => {});
    expect(native.allowScreenCapture).not.toHaveBeenCalled();

    people.unmount();
    await act(async () => {});
    expect(native.allowScreenCapture).toHaveBeenCalledTimes(1);
  });

  // An unhandled rejection fails the test, so finishing is the assertion that the app caught it.
  it('closes quietly when Android has already destroyed the activity', async () => {
    native.allowScreenCapture.mockImplementationOnce(() =>
      Promise.reject(new Error('The current activity is no longer available')),
    );

    const screen = renderHook(() => usePreventScreenCapture());
    screen.unmount();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    expect(native.allowScreenCapture).toHaveBeenCalledTimes(1);
  });
});
