import { useState } from 'react';
import { ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { fynApi } from '../../api/endpoints';
import { toUserMessage } from '../../lib/apiError';
import { FYN_NOTICE } from '../../lib/fyn';
import { spacing, typography, useTheme } from '../../theme';
import { Button } from '../Button';
import { GlassSurface } from '../GlassSurface';
import { LegalLink } from '../LegalLink';
import { FYN_HOME } from './useFynChat';

/** In the question box's place until the person has agreed, once, to what a typed question sends to the AI. */
export function FynNotice() {
  const c = useTheme();
  const { height } = useWindowDimensions();
  const client = useQueryClient();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function agree() {
    setSaving(true);
    setError(null);
    try {
      await fynApi.agree(FYN_NOTICE.version);
      await client.invalidateQueries({ queryKey: FYN_HOME });
    } catch (e) {
      setError(toUserMessage(e, "We couldn't save that. Please try again."));
    }
    setSaving(false);
  }

  const words = [typography.bodyM, { color: c.ink }];
  return (
    <GlassSurface style={styles.card}>
      {/* At large text sizes the words scroll, so that the button stays in reach and Fyn in view. */}
      <ScrollView style={{ maxHeight: height * 0.4 }} alwaysBounceVertical={false}>
        <Text accessibilityRole="header" style={[typography.labelM, styles.title, { color: c.ink }]}>{FYN_NOTICE.title}</Text>
        <Text style={words}>{FYN_NOTICE.intro}</Text>
        {FYN_NOTICE.sent.map((line) => (
          <View key={line} style={styles.point}>
            <Text style={words} accessible={false}>•</Text>
            <Text style={[words, styles.pointWords]}>{line}</Text>
          </View>
        ))}
        <Text style={[words, styles.next]}>{FYN_NOTICE.kept}</Text>
        <LegalLink label="Privacy Policy" path="/privacy" />
      </ScrollView>
      {error ? <Text accessibilityRole="alert" style={[typography.bodyM, { color: c.dangerInk }]}>{error}</Text> : null}
      <View style={styles.next}><Button label="Agree and type" onPress={() => void agree()} loading={saving} /></View>
    </GlassSurface>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 24, paddingHorizontal: spacing.md, paddingVertical: spacing.ms },
  title: { marginBottom: spacing.xs },
  next: { marginTop: spacing.sm },
  point: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.xs },
  pointWords: { flex: 1 },
});
