import { useEffect, useRef, useState, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useAuth } from './AuthContext';

// Sensible defaults for a dashboard app: don't refetch on every window focus (financial data
// doesn't change that fast), do retry once on transient failures.
function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { refetchOnWindowFocus: false, retry: 1, staleTime: 30_000 },
    },
  });
}

/**
 * Gives each signed-in account its own store of loaded data, so nothing loaded for one person can
 * be shown to the next one on the same tab. Signing out is an in-app navigation, not a page load,
 * and query keys do not name the account, so one shared store would answer the next person's
 * screens with the last person's figures.
 *
 * The store is replaced, not just emptied. A request still on its way at sign-out, or a screen that
 * stores a server answer itself once it arrives, holds the store it started with; emptying that
 * store and using it again would let the late answer land in the next account's data.
 *
 * Driven by the account in AuthContext rather than called from logout(), so every way a session can
 * end or be replaced is covered without each one having to remember it. The swap happens during
 * render, before any child renders for the new account.
 *
 * A screen already mounted keeps the store it was mounted with (React Query reads it once). That is
 * why everything showing account data sits under ProtectedRoute, which unmounts it at sign-out.
 */
export function AccountQueryProvider({ children }: { children: ReactNode }) {
  const { token, email } = useAuth();
  const account = token === null ? null : email;

  const [held, setHeld] = useState(() => ({ account, client: createQueryClient() }));
  if (held.account !== account) {
    // Going from signed out to signed in keeps the store: there was no account's data in it.
    setHeld({ account, client: held.account === null ? held.client : createQueryClient() });
  }

  // Empty the store just left, so its figures do not sit in memory until React Query's own timeout.
  const { client } = held;
  const previousClient = useRef(client);
  useEffect(() => {
    if (previousClient.current === client) return;
    previousClient.current.clear();
    previousClient.current = client;
  }, [client]);

  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
