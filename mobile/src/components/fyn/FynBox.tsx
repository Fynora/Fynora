import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import type { FynTyped, RNFile } from '../../api/endpoints';
import { toUserMessage } from '../../lib/apiError';
import { typedLine } from '../../lib/fyn';
import { pickFynScreenshot, ScreenshotTooLargeError } from '../../lib/fynScreenshot';
import { spacing, typography, useTheme } from '../../theme';
import { GlassSurface } from '../GlassSurface';
import { TextInput } from '../TextInput';
import { TextLink } from '../moneyFlow/Section';
import { FynNotice } from './FynNotice';

const MAX_QUESTION = 2000;

/** Where a question is typed. When none can be, one line in its place says why and what to do about it. */
export function FynBox({ typed, busy, onSend, onSettings, onPlans }: {
  typed: FynTyped; busy: boolean; onSend: (text: string, image?: RNFile) => void; onSettings: () => void; onPlans: () => void;
}) {
  const c = useTheme();
  const [text, setText] = useState('');
  const [image, setImage] = useState<RNFile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const line = typedLine(typed);

  if (typed.state === 'AGREE_FIRST') return <FynNotice />;
  if (typed.state !== 'READY') {
    return (
      <GlassSurface style={styles.line}>
        <Text style={[typography.bodyM, { color: c.ink }]}>{line}</Text>
        {typed.state === 'AI_OFF' ? <TextLink label="Open Settings" onPress={onSettings} /> : null}
        {typed.state === 'LIMIT_REACHED' ? <TextLink label="See Plus" onPress={onPlans} /> : null}
      </GlassSurface>
    );
  }

  async function pick() {
    try {
      const picked = await pickFynScreenshot();
      if (!picked) return;
      setError(null);
      setImage(picked);
    } catch (e) {
      setError(e instanceof ScreenshotTooLargeError ? e.message : toUserMessage(e, "We couldn't attach that screenshot. Please try again."));
    }
  }
  const canSend = !busy && (text.trim().length > 0 || image !== null);
  function send() {
    if (!canSend) return;
    onSend(text, image ?? undefined);
    setText('');
    setImage(null);
    setError(null);
  }

  return (
    <View>
      {error ? <Text accessibilityRole="alert" style={[typography.bodyM, styles.above, { color: c.dangerInk }]}>{error}</Text> : null}
      {image ? (
        <View style={styles.attached}>
          <Ionicons name="attach" size={16} color={c.mutedInk} />
          <Text numberOfLines={1} style={[typography.bodyM, styles.name, { color: c.ink }]}>{image.name}</Text>
          <Pressable onPress={() => setImage(null)} style={styles.button} accessibilityRole="button" accessibilityLabel="Remove attachment">
            <Ionicons name="close" size={18} color={c.mutedInk} />
          </Pressable>
        </View>
      ) : null}
      <GlassSurface style={styles.box}>
        <Pressable onPress={() => void pick()} style={styles.button} accessibilityRole="button" accessibilityLabel="Attach a screenshot">
          <Ionicons name="attach" size={22} color={c.ink} />
        </Pressable>
        <TextInput
          value={text} onChangeText={setText} onSubmitEditing={send} maxLength={MAX_QUESTION} returnKeyType="send"
          // The words stay, and the keyboard with them, when Send is pressed before the last answer is in.
          submitBehavior={canSend ? 'blurAndSubmit' : 'submit'}
          placeholder={image ? 'Add a question (optional)' : 'Ask about your money'} placeholderTextColor={c.mutedInk}
          accessibilityLabel="Ask about your money" style={[styles.input, { color: c.ink }]}
        />
        <Pressable onPress={send} disabled={!canSend} accessibilityRole="button" accessibilityLabel="Send" accessibilityState={{ disabled: !canSend }}
          style={[styles.send, { backgroundColor: c.primary }, !canSend && styles.off]}>
          <Ionicons name="arrow-up" size={20} color={c.onPrimary} />
        </Pressable>
      </GlassSurface>
      {/* Held back at the largest text sizes, where it would take a third of the screen from the answer. */}
      <Text maxFontSizeMultiplier={1.5} style={[typography.bodyS, styles.under, { color: c.mutedInk }]}>{line}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  line: { borderRadius: 24, paddingHorizontal: spacing.md, paddingVertical: spacing.ms },
  above: { paddingHorizontal: spacing.sm, paddingBottom: spacing.sm },
  attached: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingLeft: spacing.md },
  name: { flex: 1 },
  box: { flexDirection: 'row', alignItems: 'center', borderRadius: 28, padding: spacing.xs },
  button: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  // iOS can hand this field one used before by Home's counting amount, whose line height stays on it and sits
  // the words low (measured on iOS 27). A line height of its own, about the font's natural one, replaces that.
  input: { flex: 1, fontFamily: typography.bodyM.fontFamily, fontWeight: typography.bodyM.fontWeight, fontSize: 16, lineHeight: 20, paddingVertical: spacing.ms },
  send: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  off: { opacity: 0.4 },
  under: { textAlign: 'center', paddingTop: spacing.sm, paddingHorizontal: spacing.sm },
});
