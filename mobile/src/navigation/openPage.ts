interface AnyRoute { key?: string; name: string; state?: { index?: number; routes: readonly AnyRoute[] }; params?: object }

/** Pages without the bottom bar: one job each, with its own way out. The Import check step hides it
 *  itself (ImportScreen), and Ask Fyn opens over the tabs. */
export const PAGES_WITHOUT_BAR: readonly string[] = ['WhoIsThis', 'SettingsBankSyncConfirm'];

/**
 * The page in front: the open tab, or the page open inside it. `key` changes whenever another page
 * comes to the front, also one of the same name. A tab opened straight on an inner page has no state
 * of its own until it has rendered, so the page it was asked for (`params.screen`) stands in.
 */
export function openPage(state: { index: number; routes: readonly AnyRoute[] }): { key: string; name: string } {
  let route = state.routes[state.index];
  let key = route.key ?? route.name;
  while (route.state?.routes.length) {
    route = route.state.routes[route.state.index ?? route.state.routes.length - 1];
    key = route.key ?? `${key}/${route.name}`;
  }
  const asked = route.state ? undefined : (route.params as { screen?: unknown } | undefined)?.screen;
  return typeof asked === 'string' && route === state.routes[state.index]
    ? { key: `${key}/${asked}`, name: asked }
    : { key, name: route.name };
}
