import { readFileSync } from 'fs';
import { join } from 'path';
import { act, render } from '@testing-library/react-native';
import { Text } from 'react-native';
import {
  BaseNavigationContainer, createNavigatorFactory, useNavigation, useNavigationBuilder, useNavigationContainerRef,
  type DefaultNavigatorOptions,
} from '@react-navigation/core';
import { StackRouter, TabRouter } from '@react-navigation/routers';
import type { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import type { AppTabParamList, RootParamList } from './types';
import { useOnTabLeft } from './useOnTabLeft';

// Native-stack and bottom-tabs cannot load under Jest (see RootNavigator.test.tsx), so small navigators on the real
// routers stand in for them. AppTabs.test.tsx checks that AppTabs has this shape.
type Props = DefaultNavigatorOptions<any, any, any, any, any, any>;
function Stack({ children }: Props) {
  const { state, descriptors, NavigationContent } = useNavigationBuilder(StackRouter, { children } as any);
  return <NavigationContent>{state.routes.map((r) => <Text key={r.key}>{descriptors[r.key].render()}</Text>)}</NavigationContent>;
}
function TabBar({ children }: Props) {
  const { state, descriptors, NavigationContent } = useNavigationBuilder(TabRouter, { children } as any);
  return <NavigationContent>{state.routes.map((r) => <Text key={r.key}>{descriptors[r.key].render()}</Text>)}</NavigationContent>;
}
const Over = createNavigatorFactory(Stack)() as any;
const Tab = createNavigatorFactory(TabBar)() as any;
const More = createNavigatorFactory(Stack)() as any;

const left = jest.fn();
const Blank = () => null;
function Insights() {
  useOnTabLeft(useNavigation<BottomTabNavigationProp<AppTabParamList>>(), 'Insights', left);
  return null;
}
const MoreTab = () => (
  <More.Navigator><More.Screen name="MoreHome" component={Blank} /><More.Screen name="SettingsData" component={Blank} /><More.Screen name="Notes" component={Blank} /></More.Navigator>
);
const TabsScreen = () => (
  <Tab.Navigator>
    <Tab.Screen name="Home" component={Blank} />
    <Tab.Screen name="Transactions" component={Blank} />
    <Tab.Screen name="Import" component={Blank} />
    <Tab.Screen name="Insights" component={Insights} />
    <Tab.Screen name="More" component={MoreTab} />
  </Tab.Navigator>
);

let ref: ReturnType<typeof useNavigationContainerRef<RootParamList>>;
function App() {
  ref = useNavigationContainerRef<RootParamList>();
  return (
    <BaseNavigationContainer ref={ref} navigationInChildEnabled>
      <Over.Navigator><Over.Screen name="Tabs" component={TabsScreen} /><Over.Screen name="Fyn" component={Blank} /><Over.Screen name="QuickNote" component={Blank} /></Over.Navigator>
    </BaseNavigationContainer>
  );
}
const go = (...where: any[]) => act(async () => { (ref.navigate as any)(...where); });
const over = () => ref.getRootState()!.routes.map((r) => r.name as string);
const tabs = () => ref.getRootState()!.routes[0].state!;
const openTab = () => tabs().routes[tabs().index!];

beforeEach(async () => {
  left.mockClear();
  render(<App />);
  await act(async () => {});
});

it('opens over the tab, and closing it leaves that tab open with what it was given', async () => {
  await go('Transactions', { everything: 1 });
  await go('Fyn', { nonce: 1 });
  expect(over()).toEqual(['Tabs', 'Fyn']);
  await act(async () => { ref.goBack(); });
  expect(over()).toEqual(['Tabs']);
  expect(openTab()).toMatchObject({ name: 'Transactions', params: { everything: 1 } });
});

it('is not opened twice', async () => {
  await go('Fyn', { nonce: 1 });
  await go('Fyn', { nonce: 2 });
  expect(over()).toEqual(['Tabs', 'Fyn']);
});

// A notification, a link, or one of Fyn's own buttons.
it('closes when something opens a tab', async () => {
  await go('Fyn', { nonce: 1 });
  await go('Import');
  expect(over()).toEqual(['Tabs']);
  expect(openTab().name).toBe('Import');
});

it('closes when something opens a page in More, with the menu under that page', async () => {
  await go('Fyn', { nonce: 1 });
  await go('More', { screen: 'SettingsData', initial: false });
  expect(over()).toEqual(['Tabs']);
  expect(openTab().state?.routes.map((r) => r.name)).toEqual(['MoreHome', 'SettingsData']);
});

// "See all" on the typing screen of Quick note, and the "Your notes" card on Home.
it('closes Quick note when its "See all" opens Your notes, with the menu under that page', async () => {
  await go('QuickNote', { nonce: 1 });
  expect(over()).toEqual(['Tabs', 'QuickNote']);
  await go('More', { screen: 'Notes', initial: false });
  expect(over()).toEqual(['Tabs']);
  expect(openTab().state?.routes.map((r) => r.name)).toEqual(['MoreHome', 'Notes']);
});

it('opens Quick note over Your notes, and closing it leaves Your notes open', async () => {
  await go('More', { screen: 'Notes', initial: false });
  await go('QuickNote', { nonce: 1 });
  expect(over()).toEqual(['Tabs', 'QuickNote']);
  await act(async () => { ref.goBack(); });
  expect(over()).toEqual(['Tabs']);
  expect(openTab().state?.routes.map((r) => r.name)).toEqual(['MoreHome', 'Notes']);
});

it('is what the app itself allows', () => {
  expect(readFileSync(join(__dirname, 'RootNavigator.tsx'), 'utf8')).toMatch(/^\s+navigationInChildEnabled$/m);
});

describe('leaving a tab', () => {
  it('is not Fyn opening over it', async () => {
    await go('Insights');
    await go('Fyn', { nonce: 1 });
    await act(async () => { ref.goBack(); });
    expect(left).not.toHaveBeenCalled();
  });
  it('is going to another tab, once each time', async () => {
    await go('Insights');
    await go('Home');
    await go('Transactions');
    expect(left).toHaveBeenCalledTimes(1);
    await go('Insights');
    await go('Home');
    expect(left).toHaveBeenCalledTimes(2);
  });
  it('is also going to another tab from Fyn', async () => {
    await go('Insights');
    await go('Fyn', { nonce: 1 });
    await go('Import');
    expect(left).toHaveBeenCalledTimes(1);
  });
});
