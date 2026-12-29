import { AccessibilityInfo } from 'react-native';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import { useScreenReaderOn } from './useScreenReaderOn';

let tell: (on: boolean) => void;
const remove = jest.fn();

beforeEach(() => {
  remove.mockClear();
  jest.spyOn(AccessibilityInfo, 'addEventListener').mockImplementation(((_: string, run: typeof tell) => {
    tell = run;
    return { remove };
  }) as never);
});
afterEach(() => jest.restoreAllMocks());

it('knows a screen reader that was on before, and follows it being switched', async () => {
  jest.spyOn(AccessibilityInfo, 'isScreenReaderEnabled').mockResolvedValue(true);
  const { result, unmount } = renderHook(() => useScreenReaderOn());
  await waitFor(() => expect(result.current).toBe(true));
  act(() => tell(false));
  expect(result.current).toBe(false);
  unmount();
  expect(remove).toHaveBeenCalledTimes(1);
});

it('counts as off when the phone cannot say', async () => {
  jest.spyOn(AccessibilityInfo, 'isScreenReaderEnabled').mockRejectedValue(new Error('no answer'));
  const { result } = renderHook(() => useScreenReaderOn());
  await act(async () => undefined);
  expect(result.current).toBe(false);
});
