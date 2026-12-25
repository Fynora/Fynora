import { useNavigation, type NavigationProp, type ParamListBase } from '@react-navigation/native';
import { useQuery } from '@tanstack/react-query';
import { entitlementsApi, type FynQuestion } from '../../api/endpoints';
import { trackNavigation, type NavEntryPointId } from '../../lib/trackNavigation';

/** Whether tapped answers are switched on and in this person's plan. While they are not, everything stays as it was. */
export function useFynOn(): { on: boolean; known: boolean } {
  // The same key PremiumFeatureGate reads.
  const { data, isLoading } = useQuery({ queryKey: ['entitlements'], queryFn: () => entitlementsApi.mine() });
  return { on: data?.features?.FYN_CHAT === true && data.features.FYN_ANSWERS === true, known: !isLoading };
}

/** Opens Ask Fyn from anywhere in the tabs, on a new chat, with a question that has a ready answer or without one. */
export function useOpenFyn() {
  const navigation = useNavigation<NavigationProp<ParamListBase>>();
  return (ask?: FynQuestion, entry: NavEntryPointId = 'contextual') => {
    trackNavigation('ask-fyn', entry);
    // The screen may be open already, so each opening carries a number. initial: false keeps the More menu
    // underneath when that tab was never opened, or there would be no way back.
    navigation.navigate('More', { screen: 'Fyn', params: { ask, nonce: Date.now() }, initial: false });
  };
}
