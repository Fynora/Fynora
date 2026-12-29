import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import { useQueryClient } from '@tanstack/react-query';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FynView } from '../components/fyn/FynView';
import { PastChats } from '../components/fyn/PastChats';
import { FYN_HOME, useFynChat } from '../components/fyn/useFynChat';
import { GlassScreen } from '../components/GlassScreen';
import type { OverTabsParamList } from '../navigation/types';
import { spacing, typography, useTheme } from '../theme';

/** Ask Fyn with tapped answers (docs/superpowers/specs/2026-12-25-ask-fyn-redesign-design.md). */
export function FynAnswersScreen() {
  const c = useTheme();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation();
  const { params } = useRoute<RouteProp<OverTabsParamList, 'Fyn'>>();
  const client = useQueryClient();
  const chat = useFynChat();
  const { fresh, ask } = chat;
  const [past, setPast] = useState(false);

  // This screen can be open already when something else opens it. Each opening is answered once, in a new
  // chat; the last one is the first under "Past chats".
  const answered = useRef<number | null>(null);
  useEffect(() => {
    if (!params || params.nonce === answered.current) return;
    answered.current = params.nonce;
    setPast(false);
    fresh();
    void client.invalidateQueries({ queryKey: FYN_HOME });
    if (params.ask) ask(params.ask);
  }, [params, fresh, ask, client]);

  const button = (label: string, icon: 'chevron-back' | 'time-outline' | 'add', onPress: () => void) => (
    <Pressable onPress={onPress} style={styles.button} accessibilityRole="button" accessibilityLabel={label}>
      <Ionicons name={icon} size={icon === 'add' ? 26 : 22} color={c.ink} />
    </Pressable>
  );
  return (
    <GlassScreen style={[styles.screen, { paddingTop: insets.top }]}>
      <View style={styles.head}>
        {button('Back', 'chevron-back', () => navigation.goBack())}
        <Text accessibilityRole="header" numberOfLines={1} style={[typography.numberM, styles.title, { color: c.ink }]}>Ask Fyn</Text>
        {button('Past chats', 'time-outline', () => setPast(true))}
        {button('New chat', 'add', fresh)}
      </View>
      <FynView chat={chat} openedFrom={params?.place} />
      <PastChats visible={past} current={chat.chatId} onClose={() => setPast(false)} onOpen={(id) => { setPast(false); chat.open(id); }} />
    </GlassScreen>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  head: { flexDirection: 'row', alignItems: 'center', minHeight: 52, paddingHorizontal: spacing.sm },
  button: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  title: { flex: 1 },
});
