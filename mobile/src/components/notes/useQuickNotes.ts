import { useNavigation, type NavigationProp, type ParamListBase } from '@react-navigation/native';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { entitlementsApi, notesApi, type QuickNotesPage } from '../../api/endpoints';

/** The notes kept on the phone. Whatever saves, changes or removes a note marks this stale. */
export const NOTES_QUERY_KEY = ['quick-notes'] as const;

/**
 * Whether quick notes are switched on for this person. `known` is true once the server has said, one
 * way or the other. It stays false while the plan could not be read: a screen then cannot tell "off"
 * from "no signal", and must not act as if it were off. `failed` is true when it could not be read and
 * there is no earlier answer to go by.
 *
 * With `ask` false the server is not asked: the answer is whatever the app already holds, if anything.
 * That is for the box in front of the app lock, which reads nothing as it opens.
 */
export function useQuickNotesOn(ask = true): { on: boolean; known: boolean; failed: boolean } {
  // The same key PremiumFeatureGate and Ask Fyn read, so the plan is asked for once.
  const { data, isError } = useQuery({ queryKey: ['entitlements'], queryFn: () => entitlementsApi.mine(), enabled: ask });
  return { on: data?.features?.QUICK_NOTES === true, known: data !== undefined, failed: isError && data === undefined };
}

/** This person's notes, newest first, asked for only while quick notes are on. */
export function useNotes(enabled: boolean): UseQueryResult<QuickNotesPage> {
  return useQuery({ queryKey: NOTES_QUERY_KEY, queryFn: () => notesApi.list(), enabled });
}

/** Opens the typing screen over whatever is on screen. */
export function useOpenQuickNote(): () => void {
  const navigation = useNavigation<NavigationProp<ParamListBase>>();
  // The screen may be open already, so each opening carries a number: the box takes the keyboard again.
  return () => navigation.navigate('QuickNote', { nonce: Date.now() });
}
