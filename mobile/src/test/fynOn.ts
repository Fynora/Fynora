import type { QueryClient } from '@tanstack/react-query';

/** The plan as the server sends it, with tapped answers switched on or not. */
export const fynPlan = (on: boolean) =>
  ({ planCode: 'FREE', planName: 'Free', features: { FYN_CHAT: true, ...(on ? { FYN_ANSWERS: true } : {}) } });

/** Fills the cache, so a screen knows from its first frame. */
export const setFynPlan = (client: QueryClient, on: boolean) => client.setQueryData(['entitlements'], fynPlan(on));
