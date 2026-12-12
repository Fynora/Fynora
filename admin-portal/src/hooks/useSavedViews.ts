import { useCallback, useRef, useState } from 'react';
import { useAdminAuth } from '../context/AdminAuthContext';
import { safeStorage } from '../lib/safeStorage';

export interface SavedView<T extends Record<string, string>> {
  name: string;
  values: T;
}

function readViews<T extends Record<string, string>>(storageKey: string | null): SavedView<T>[] {
  if (storageKey === null) return [];
  try {
    const raw = safeStorage.getItem(storageKey);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    // Corrupt/foreign localStorage value under this key -- treat as "no saved views" rather than
    // throwing and breaking the whole page over a client-side-only convenience feature.
    return [];
  }
}

/**
 * Until 2026-12 every admin on a browser shared one list per page, stored under the bare page key.
 * Nothing records whose it was, so it goes to the first admin to open the page since, unless they
 * already have views of their own, and is then gone for everyone else. The old copy is removed only
 * once the admin has a list stored, so a browser that refuses the write loses nothing.
 */
function takeOverSharedViews(pageKey: string, storageKey: string | null) {
  if (storageKey === null) return;
  const shared = safeStorage.getItem(pageKey);
  if (shared === null) return;
  if (safeStorage.getItem(storageKey) === null) safeStorage.setItem(storageKey, shared);
  if (safeStorage.getItem(storageKey) !== null) safeStorage.removeItem(pageKey);
}

/**
 * Admin Portal Phase 5 (Shared Filtering Framework) -- persists a named list of filter-value
 * snapshots per page in localStorage, keyed by `pageKey` (e.g. "finora-admin-views-users") and
 * the signed-in admin's email, so that neither pages nor admins on one browser share a list: a view
 * can hold a customer's name or email as its search text. Generic over T so each page defines
 * its own filter shape (Users: { q, status }; Activity Feed: { q, dateFrom, dateTo, sortDir }) --
 * this hook doesn't know or care what the keys mean, it only stores/retrieves/deletes named
 * snapshots of whatever flat string-keyed object the caller gives it. Pairs with FilterBar's
 * `savedViews` prop, which is the only place this hook is consumed from today (Users.tsx,
 * AuditLog.tsx) -- nothing about the hook itself is FilterBar-specific though.
 *
 * Deliberately client-side only, no backend table -- these are personal shortcuts stored in one
 * admin's own browser, not a shared team resource. A future phase could promote this to a real
 * `saved_views` table if cross-device/cross-admin sharing turns out to matter; nothing here
 * blocks that later.
 *
 * When it is not known who is signed in (a session restored after the stored email was cleared),
 * views last until the page is left and nothing is written.
 */
export function useSavedViews<T extends Record<string, string>>(pageKey: string) {
  const { email } = useAdminAuth();
  const storageKey = email === null ? null : `${pageKey}:${email}`;
  const load = () => {
    takeOverSharedViews(pageKey, storageKey);
    return { storageKey, views: readViews<T>(storageKey) };
  };
  const [loaded, setLoaded] = useState(load);
  // Another admin, with the page still open: their list, before the old one can be shown or saved
  // under their name.
  const current = loaded.storageKey === storageKey ? loaded : load();
  if (current !== loaded) setLoaded(current);
  const { views } = current;
  // Bug 46. save()/remove() used to compute their result from the `views` closed over at render
  // time, via a `[views, persist]` dependency. That closure is only as fresh as the last commit --
  // it does not update again until React re-renders -- so two calls landing before a render could
  // run (a fast Enter-then-click, or a double-click on the same save button) both read the SAME
  // pre-update `views`, and the second's state update silently overwrote the first's result.
  // Mirroring the latest value in a ref, updated synchronously inside persist() itself, means the
  // very next call -- even one still in the same tick -- reads what the previous call just wrote,
  // not a stale render-time snapshot.
  const viewsRef = useRef(views);
  viewsRef.current = views;

  const persist = useCallback((next: SavedView<T>[]) => {
    viewsRef.current = next;
    setLoaded({ storageKey, views: next });
    // Bug fix: this used to call localStorage.setItem directly, unlike readViews() above --
    // in a storage-restricted browser (private browsing with 0 quota, a policy blocking site
    // data), setItem throws INSIDE the click handler after setLoaded already ran: the UI
    // shows the view as saved, but nothing actually persisted, and it silently disappears on the
    // next reload with no error shown. safeStorage.setItem swallows that the same way
    // readViews()'s own try/catch already does for reads.
    if (storageKey !== null) safeStorage.setItem(storageKey, JSON.stringify(next));
  }, [storageKey]);

  /** Overwrites any existing view with the same name -- saving under a name you've already used
   *  updates it in place rather than creating a confusing duplicate. */
  const save = useCallback((name: string, values: T) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    const withoutExisting = viewsRef.current.filter((v) => v.name !== trimmed);
    persist([...withoutExisting, { name: trimmed, values }]);
  }, [persist]);

  const remove = useCallback((name: string) => {
    persist(viewsRef.current.filter((v) => v.name !== name));
  }, [persist]);

  return { views, save, remove };
}
