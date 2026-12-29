import { Dimensions, Platform, StyleSheet, Text, View } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { BottomTabBarHeightCallbackContext } from '@react-navigation/bottom-tabs';
import { FloatingTabBar } from './FloatingTabBar';
import { pillFrame, pillWidth, tabWidths } from './tabBarLayout';
import { showTabBar, TabBarScrollContext, type TabBarScroll } from './useTabBarScroll';
import { light } from '../theme/palette';
import { shadows } from '../theme';
import { useKeyboardVisible } from '../lib/useKeyboardVisible';
import { useReduceTransparency } from '../lib/useReduceTransparency';
import { __setHapticsStateForTests } from '../lib/haptics';
import { expectHaptics } from '../test/haptics';

// The global stand-in for @react-navigation/native (src/test/setup.ts) has no CommonActions.
jest.mock('@react-navigation/native', () => ({
  CommonActions: { navigate: (name: string, params?: object) => ({ type: 'NAVIGATE', payload: { name, params } }) },
}));
// The real package cannot load under that stand-in; the pill needs only the height callback
// context, which the test imports back from this mock to provide its own callback.
jest.mock('@react-navigation/bottom-tabs', () => ({
  BottomTabBarHeightCallbackContext: require('react').createContext(undefined),
}));
jest.mock('../lib/useKeyboardVisible', () => ({ useKeyboardVisible: jest.fn(() => false) }));
jest.mock('../lib/useReduceTransparency', () => ({ useReduceTransparency: jest.fn(() => false) }));
jest.mock('./useTabBarScroll', () => ({ ...jest.requireActual('./useTabBarScroll'), showTabBar: jest.fn() }));

const ROUTES = ['Home', 'Transactions', 'Import', 'Insights', 'More'];

function setup({ index = 0, defaultPrevented = false, bottom = 34, importHides = false, more = undefined as string | undefined, scroll = null as TabBarScroll | null } = {}) {
  let inMore = more;
  let open = index;
  const routes = () => ROUTES.map((name) => ({
    key: `${name}-k`, name, params: undefined,
    ...(name === 'More' && inMore ? { state: { index: 0, routes: [{ key: `${inMore}-k`, name: inMore }] } } : {}),
  }));
  const descriptors = Object.fromEntries(routes().map((r) => [r.key, {
    options: {
      tabBarActiveTintColor: '#111111',
      tabBarInactiveTintColor: '#999999',
      tabBarIcon: ({ color }: { color: string }) => <Text>{`icon ${r.name} ${color}`}</Text>,
      ...(r.name === 'Import' && importHides ? { tabBarStyle: { display: 'none' } } : {}),
      ...(r.name === 'Import' ? { tabBarButton: () => <View accessible accessibilityLabel="Quick actions" accessibilityRole="button" /> } : {}),
    },
  }]));
  const navigation = { emit: jest.fn(() => ({ defaultPrevented })), dispatch: jest.fn() };
  const onHeight = jest.fn();
  const tree = () => (
    <TabBarScrollContext.Provider value={scroll}>
    <BottomTabBarHeightCallbackContext.Provider value={onHeight}>
      <FloatingTabBar
        state={{ key: 'tabs-k', index: open, routes: routes() } as never}
        descriptors={descriptors as never}
        navigation={navigation as never}
        insets={{ top: 0, bottom, left: 0, right: 0 }}
      />
    </BottomTabBarHeightCallbackContext.Provider>
    </TabBarScrollContext.Provider>
  );
  const view = render(tree());
  const goTo = (tab: number, page?: string) => {
    open = tab;
    inMore = page;
    view.rerender(tree());
  };
  return { navigation, onHeight, goTo, rerenderSame: () => view.rerender(tree()) };
}

beforeEach(() => {
  (useKeyboardVisible as jest.Mock).mockReturnValue(false);
  (useReduceTransparency as jest.Mock).mockReturnValue(false);
});

describe('FloatingTabBar', () => {
  it('shows the four tabs, then "+"', () => {
    setup();
    const order = screen.getAllByRole('button').map((b) => b.props.accessibilityLabel);
    expect(order).toEqual(['Home', 'Transactions', 'Insights', 'More', 'Quick actions']);
  });

  it('marks the row as a tab list, so screen readers announce each tab and its position', () => {
    // Same as the library's own bar (BottomTabBar.tsx: role="tablist" on the row). Without it
    // VoiceOver and TalkBack read the tabs as unrelated buttons, with no "tab, 2 of 4".
    setup();
    expect(screen.getByTestId('tab-pill-glass').props.accessibilityRole).toBe('tablist');
  });

  it('marks the open tab selected and colours it with the active tint', () => {
    setup({ index: 1 });
    expect(screen.getByTestId('tab-Transactions')).toBeSelected();
    expect(screen.getByTestId('tab-Home')).not.toBeSelected();
    expect(screen.getByText('icon Transactions #111111')).toBeTruthy();
    expect(screen.getByText('icon Home #999999')).toBeTruthy();
  });

  it('a press on another tab sends tabPress and navigates to it', () => {
    const { navigation } = setup({ index: 0 });
    fireEvent.press(screen.getByTestId('tab-Insights'));
    expect(navigation.emit).toHaveBeenCalledWith({
      type: 'tabPress', target: 'Insights-k', canPreventDefault: true,
      data: { behavior: { scrollToTop: false, popToTop: false } },
    });
    expect(navigation.dispatch).toHaveBeenCalledWith({ type: 'NAVIGATE', payload: { name: 'Insights', params: undefined }, target: 'tabs-k' });
  });

  it('a press on the open tab sends popToTop and does not navigate', () => {
    const { navigation } = setup({ index: 4 });
    fireEvent.press(screen.getByTestId('tab-More'));
    expect(navigation.emit).toHaveBeenCalledWith(expect.objectContaining({
      target: 'More-k', data: { behavior: { scrollToTop: true, popToTop: true } },
    }));
    expect(navigation.dispatch).not.toHaveBeenCalled();
  });

  it('one selection per tab press, also on the tab already open', () => {
    setup({ index: 0 });
    fireEvent.press(screen.getByTestId('tab-Transactions'));
    expectHaptics({ selection: 1 });
    fireEvent.press(screen.getByTestId('tab-Home'));
    expectHaptics({ selection: 2 });
  });

  it('no selection when haptics are off', () => {
    __setHapticsStateForTests('off');
    setup({ index: 0 });
    fireEvent.press(screen.getByTestId('tab-Transactions'));
    expectHaptics({});
  });

  it('no selection on a long press, which only sends tabLongPress', () => {
    setup({ index: 0 });
    fireEvent(screen.getByTestId('tab-Insights'), 'longPress');
    expectHaptics({});
  });

  it('does not navigate when a listener prevents the press', () => {
    const { navigation } = setup({ index: 0, defaultPrevented: true });
    fireEvent.press(screen.getByTestId('tab-Insights'));
    expect(navigation.dispatch).not.toHaveBeenCalled();
  });

  it('a long press sends tabLongPress', () => {
    const { navigation } = setup();
    fireEvent(screen.getByTestId('tab-Insights'), 'longPress');
    expect(navigation.emit).toHaveBeenCalledWith({ type: 'tabLongPress', target: 'Insights-k' });
  });

  it('names only the open tab, and keeps the others\' names for a screen reader', () => {
    setup({ index: 1 });
    expect(screen.getByText('Transactions')).toBeTruthy();
    for (const other of ['Home', 'Insights', 'More']) {
      expect(screen.queryByText(other)).toBeNull();
      expect(screen.getByLabelText(other)).toBeTruthy();
    }
  });

  it('names no tab while the Import page is open, which "+" leads to', () => {
    setup({ index: 2 });
    for (const tab of ['Home', 'Transactions', 'Insights', 'More']) {
      expect(screen.queryByText(tab)).toBeNull();
      expect(screen.getByTestId(`tab-${tab}`)).not.toBeSelected();
    }
  });

  it('keeps the name on one line, caps its growth at 1.3 times and shrinks it before cutting it off', () => {
    setup({ index: 1 });
    expect(screen.getByText('Transactions').props).toMatchObject({
      numberOfLines: 1, maxFontSizeMultiplier: 1.3, adjustsFontSizeToFit: true, minimumFontScale: 0.7,
    });
  });

  it('drops the open tab\'s icon, not its name, on a phone too narrow for both', () => {
    const real = Dimensions.get('window');
    const narrow = jest.spyOn(require('react-native'), 'useWindowDimensions').mockReturnValue({ ...real, width: 320, fontScale: 1 });
    try {
      setup({ index: 1 });
      expect(tabWidths(pillWidth(320), 'Transactions', 1).iconWithName).toBe(false);
      expect(screen.getByText('Transactions')).toBeTruthy();
      expect(screen.queryByText('icon Transactions #111111')).toBeNull();
      expect(screen.getByText('icon Home #999999')).toBeTruthy();
    } finally {
      narrow.mockRestore();
    }
  });

  it('reports the height it covers to the navigator', () => {
    const { onHeight } = setup({ bottom: 34 });
    expect(onHeight).toHaveBeenLastCalledWith(88);
  });

  it('sits in its frame: 14 pt from each side on a phone, at most 480 pt wide', () => {
    setup({ bottom: 34 });
    const frame = pillFrame(Dimensions.get('window').width, 34);
    expect(screen.getByTestId('tab-bar')).toHaveStyle({ left: frame.left, width: frame.width, bottom: 28, height: 60 });
  });

  it('is pressable and readable while the keyboard is down', () => {
    setup();
    const pill = screen.getByTestId('tab-bar');
    expect(pill.props.pointerEvents).toBe('box-none');
    expect(pill.props.accessibilityElementsHidden).toBe(false);
  });

  it('cannot be pressed and is hidden from screen readers while the keyboard is up', () => {
    (useKeyboardVisible as jest.Mock).mockReturnValue(true);
    setup();
    const pill = screen.getByTestId('tab-bar', { includeHiddenElements: true });
    expect(pill.props.pointerEvents).toBe('none');
    expect(pill.props.accessibilityElementsHidden).toBe(true);
    expect(pill.props.importantForAccessibility).toBe('no-hide-descendants');
  });

  it('is out of the way while the open tab hides it, and there for every other tab', () => {
    setup({ index: 2, importHides: true });
    const pill = screen.getByTestId('tab-bar', { includeHiddenElements: true });
    expect(pill.props.pointerEvents).toBe('none');
    expect(pill.props.accessibilityElementsHidden).toBe(true);
    screen.unmount();
    setup({ index: 0, importHides: true });
    expect(screen.getByTestId('tab-bar').props.pointerEvents).toBe('box-none');
  });

  it('pill comes back when the keyboard closes', () => {
    (useKeyboardVisible as jest.Mock).mockReturnValue(true);
    const { rerenderSame } = setup();
    expect(screen.getByTestId('tab-bar', { includeHiddenElements: true }).props.pointerEvents).toBe('none');
    (useKeyboardVisible as jest.Mock).mockReturnValue(false);
    rerenderSame();
    expect(screen.getByTestId('tab-bar').props.pointerEvents).toBe('box-none');
    expect(screen.getByTestId('tab-bar').props.accessibilityElementsHidden).toBe(false);
  });

  it.each(['WhoIsThis', 'SettingsBankSyncConfirm'])('is not there on %s, and is again on the page before it', (page) => {
    const { goTo } = setup({ index: 4, more: page });
    expect(screen.getByTestId('tab-bar', { includeHiddenElements: true }).props).toMatchObject({
      pointerEvents: 'none', accessibilityElementsHidden: true,
    });
    goTo(4, 'MoreHome');
    expect(screen.getByTestId('tab-bar').props.pointerEvents).toBe('box-none');
  });

  describe('with a page\'s scroll', () => {
    const value = <T,>(v: T) => ({ get: () => v, set: jest.fn(), value: v }) as never;
    const scrolledTo = (offset: number): TabBarScroll => ({
      offset: value(offset), max: value(104), movedBy: value(0), returning: value(false), follows: value(true), settleMs: value(400),
    });
    beforeEach(() => (showTabBar as jest.Mock).mockClear());

    it('is as far down as the page sent it, and still pressable part way', () => {
      setup({ scroll: scrolledTo(40) });
      expect(screen.getByTestId('tab-bar')).toHaveAnimatedStyle({ transform: [{ translateY: 40 }] });
      expect(screen.getByTestId('tab-bar').props.pointerEvents).toBe('box-none');
    });

    it('comes back when another page comes to the front, and only then', () => {
      const scroll = scrolledTo(104);
      const { goTo, rerenderSame } = setup({ index: 0, scroll });
      expect(showTabBar).toHaveBeenCalledTimes(1);
      rerenderSame();
      expect(showTabBar).toHaveBeenCalledTimes(1);
      goTo(4, 'MoreHome');
      expect(showTabBar).toHaveBeenCalledTimes(2);
      goTo(4, 'Accounts');
      expect(showTabBar).toHaveBeenCalledTimes(3);
      expect(showTabBar).toHaveBeenLastCalledWith(scroll);
    });
  });

  it('uses the solid card colour when Reduce Transparency is on', () => {
    (useReduceTransparency as jest.Mock).mockReturnValue(true);
    setup();
    expect(screen.getByTestId('tab-pill-glass')).toHaveStyle({ backgroundColor: light.card });
  });
});

// Android's elevation shadow shows through the see-through pill as a grey rim round a white box
// (Pixel 10 emulator, 2026-10-16). The box shadow sits on the unclipped wrapper on both platforms.
describe.each(['ios', 'android'])('the pill shadow on %s', (os) => {
  const original = Platform.OS;
  beforeEach(() => { (Platform as { OS: string }).OS = os; });
  afterEach(() => { (Platform as { OS: string }).OS = original; });

  it('is the card box shadow on the wrapper, with no elevation anywhere', () => {
    setup();
    const wrap = StyleSheet.flatten(screen.getByTestId('tab-pill').props.style);
    const glass = StyleSheet.flatten(screen.getByTestId('tab-pill-glass').props.style);
    expect(wrap.boxShadow).toEqual(shadows.card);
    expect(wrap.elevation).toBeUndefined();
    expect(glass.elevation).toBeUndefined();
    // "+" floats on its own, so it casts the same one.
    expect(StyleSheet.flatten(screen.getByTestId('tab-own-Import').props.style).boxShadow).toEqual(shadows.card);
  });
});

// Android has no blur, so a see-through pill let the page show through its labels: a card's
// figures and bank logos read through "Insights" (Pixel 10 emulator, 2026-10-16). The elevation it
// had before painted the pill's middle white by accident; it now has the solid card fill instead.
it('fills the pill solid on Android, where nothing blurs what is behind it', () => {
  const original = Platform.OS;
  (Platform as { OS: string }).OS = 'android';
  try {
    setup();
    expect(StyleSheet.flatten(screen.getByTestId('tab-pill-glass').props.style).backgroundColor).toBe(light.card);
  } finally {
    (Platform as { OS: string }).OS = original;
  }
});
