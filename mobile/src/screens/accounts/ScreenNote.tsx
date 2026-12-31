import { useEffect } from 'react';
import { AccessibilityInfo, Platform, Text } from 'react-native';
import { SHEET_CLOSE_MS } from '../../components/sheet/FaceSheet';
import { typography, useTheme } from '../../theme';
import type { AccountsScreenState } from './useAccountsScreen';

/** Why the account that was open is not there any more. */
export function ScreenNote({ deleted, gone }: Pick<AccountsScreenState, 'deleted' | 'gone'>) {
  const c = useTheme();
  const text = deleted !== null ? `${deleted} was deleted from Fynora.` : gone ? 'This account is no longer here.' : null;
  useEffect(() => {
    // Android says it from the live region. VoiceOver drops what is said while the sheet slides away.
    if (text === null || Platform.OS !== 'ios') return;
    const timer = setTimeout(() => AccessibilityInfo.announceForAccessibility(text), SHEET_CLOSE_MS);
    return () => clearTimeout(timer);
  }, [text]);
  if (text === null) return null;
  return <Text accessibilityLiveRegion="polite" style={[typography.bodyM, { color: c.ink }]}>{text}</Text>;
}
