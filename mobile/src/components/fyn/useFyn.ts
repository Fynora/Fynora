import { useNavigation, type NavigationProp, type ParamListBase } from '@react-navigation/native';
import { useQuery } from '@tanstack/react-query';
import { entitlementsApi, type FynQuestion } from '../../api/endpoints';
import { trackNavigation, type NavEntryPointId } from '../../lib/trackNavigation';
import type { FynPlace } from '../../navigation/types';

/** Whether tapped answers are switched on and in this person's plan. While they are not, everything stays as it was. */
export function useFynOn(): { on: boolean; known: boolean } {
  // The same key PremiumFeatureGate reads.
  const { data, isLoading } = useQuery({ queryKey: ['entitlements'], queryFn: () => entitlementsApi.mine() });
  return { on: data?.features?.FYN_CHAT === true && data.features.FYN_ANSWERS === true, known: !isLoading };
}

/** Opens Ask Fyn over whatever is on screen, on a new chat: with a question that has a ready answer, or from a place
 *  its first question should fit. */
export function useOpenFyn() {
  const navigation = useNavigation<NavigationProp<ParamListBase>>();
  return ({ ask, place, entry = 'contextual' }: { ask?: FynQuestion; place?: FynPlace; entry?: NavEntryPointId } = {}) => {
    trackNavigation('ask-fyn', entry);
    // The screen may be open already, so each opening carries a number.
    navigation.navigate('Fyn', { ask, place, nonce: Date.now() });
  };
}
