import { openPage } from './openPage';

const tab = (name: string, more: object = {}) => ({ key: `${name}-1`, name, ...more });

it('is the open tab when nothing is open inside it', () => {
  expect(openPage({ index: 1, routes: [tab('Home'), tab('Transactions')] })).toEqual({ key: 'Transactions-1', name: 'Transactions' });
});

it('is the page open inside the tab', () => {
  const state = { index: 1, routes: [{ key: 'a', name: 'MoreHome' }, { key: 'b', name: 'Person' }] };
  expect(openPage({ index: 0, routes: [tab('More', { state })] })).toEqual({ key: 'b', name: 'Person' });
});

it('tells two pages of the same name apart', () => {
  const at = (key: string) => openPage({ index: 0, routes: [tab('More', { state: { index: 0, routes: [{ key, name: 'Person' }] } })] });
  expect(at('b').key).not.toBe(at('c').key);
});

it('takes the last page where the state does not say which', () => {
  const state = { routes: [{ name: 'MoreHome' }, { name: 'WhoIsThis' }] };
  expect(openPage({ index: 0, routes: [tab('More', { state })] }).name).toBe('WhoIsThis');
});

it('is the page a tab was asked to open on, before the tab has rendered, and not after', () => {
  const params = { screen: 'WhoIsThis' };
  expect(openPage({ index: 0, routes: [tab('More', { params })] }).name).toBe('WhoIsThis');
  // The page asked for was left since: the state says where the tab is now.
  const state = { index: 0, routes: [{ key: 'a', name: 'MoreHome' }] };
  expect(openPage({ index: 0, routes: [tab('More', { params, state })] }).name).toBe('MoreHome');
});
