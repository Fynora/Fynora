import { readdirSync, readFileSync, statSync } from 'fs';
import { join } from 'path';
import { createElement, type ReactNode } from 'react';
import { renderHook } from '@testing-library/react-native';
import ts from 'typescript';
import { Observe, useObserve } from 'expo-observe';
import { LaunchCoveredProvider } from '../components/AppModal';
import {
  configureObserve,
  OBSERVE_FILTERED_PARAMS,
  useMarkAppInteractive,
  useMarkInteractive,
} from './observe';

const SRC = join(__dirname, '..');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

/** Top-level property names of every object type a route's param type can be (`{ ... } | undefined`). */
function paramKeys(node: ts.TypeNode): string[] {
  if (ts.isUnionTypeNode(node)) return node.types.flatMap(paramKeys);
  if (ts.isParenthesizedTypeNode(node)) return paramKeys(node.type);
  if (ts.isTypeLiteralNode(node)) {
    return node.members.flatMap((m) => (m.name && ts.isIdentifier(m.name) ? [m.name.text] : []));
  }
  return [];
}

/** Every `type XParamList = { Route: Params; ... }` in src, with the param keys each one declares. */
function declaredParamKeys(): Map<string, string[]> {
  const found = new Map<string, string[]>();
  for (const file of sourceFiles(SRC)) {
    const text = readFileSync(file, 'utf8');
    if (!text.includes('ParamList')) continue;
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
    source.forEachChild((node) => {
      if (!ts.isTypeAliasDeclaration(node) || !node.name.text.endsWith('ParamList')) return;
      if (!ts.isTypeLiteralNode(node.type)) return;
      const keys = node.type.members.flatMap((route) =>
        ts.isPropertySignature(route) && route.type ? paramKeys(route.type) : [],
      );
      found.set(node.name.text, keys);
    });
  }
  return found;
}

describe('Expo Observe route-param filter', () => {
  it('finds the param lists it is meant to guard', () => {
    // If a refactor moved or renamed these, the test below would pass on nothing.
    expect([...declaredParamKeys().keys()]).toEqual(
      expect.arrayContaining(['AuthStackParamList', 'MoreStackParamList', 'AppTabParamList']),
    );
  });

  it('filters every route param key the app declares', () => {
    const filtered = new Set(OBSERVE_FILTERED_PARAMS);
    const missing = [...declaredParamKeys()].flatMap(([list, keys]) =>
      keys.filter((key) => !filtered.has(key)).map((key) => `${list}.${key}`),
    );
    expect(missing).toEqual([]);
  });

  it('reads nested params, not just the route names', () => {
    // Guards paramKeys itself: AuthStack's Register params are `{ ... } | undefined`.
    expect(declaredParamKeys().get('AuthStackParamList')).toEqual(
      expect.arrayContaining(['email', 'phoneNumber', 'token']),
    );
  });

  it('passes the filter to the React Navigation integration in one configure call', () => {
    configureObserve();
    expect(Observe.configure).toHaveBeenCalledTimes(1);
    expect(Observe.configure).toHaveBeenCalledWith({
      integrations: { 'react-navigation': { filteredParams: [...OBSERVE_FILTERED_PARAMS] } },
    });
  });
});

describe('useMarkInteractive', () => {
  // The global mock's useObserve returns one shared jest.fn, as the real hook returns one per screen.
  const screenMark = useObserve().markInteractive as jest.Mock;
  const appMark = Observe.markInteractive as jest.Mock;

  beforeEach(() => {
    screenMark.mockClear();
    appMark.mockClear();
  });

  function launching(covered: { value: boolean }) {
    return function LaunchCovered({ children }: { children: ReactNode }) {
      return createElement(LaunchCoveredProvider, { value: covered.value }, children);
    };
  }

  it('marks the screen once it is ready', () => {
    const { rerender } = renderHook(({ ready }: { ready: boolean }) => useMarkInteractive(ready), {
      initialProps: { ready: false },
    });
    expect(screenMark).not.toHaveBeenCalled();

    rerender({ ready: true });
    expect(screenMark).toHaveBeenCalledTimes(1);
    expect(appMark).not.toHaveBeenCalled();
  });

  it('waits for the launch animation to finish', () => {
    const covered = { value: true };
    const { rerender } = renderHook(() => useMarkInteractive(true), { wrapper: launching(covered) });
    expect(screenMark).not.toHaveBeenCalled();

    covered.value = false;
    rerender({});
    expect(screenMark).toHaveBeenCalledTimes(1);
  });

  it('marks app-wide only, for a component outside a navigator screen', () => {
    const covered = { value: true };
    const { rerender } = renderHook(() => useMarkAppInteractive(true), { wrapper: launching(covered) });
    expect(appMark).not.toHaveBeenCalled();

    covered.value = false;
    rerender({});
    expect(appMark).toHaveBeenCalledTimes(1);
    expect(screenMark).not.toHaveBeenCalled();
  });
});
