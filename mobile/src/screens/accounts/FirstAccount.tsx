import { StyleSheet, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { BIG_TEXT_MAX_SCALE, HeroText } from '../../components/moneyFlow/HeroText';
import { HeroButton, HeroLink, HeroPanel } from '../../components/moneyFlow/MoneyFlowHero';
import { FLOW_TONES } from '../../lib/heroTones';
import { spacing } from '../../theme';

const STEPS = [
  ['document-text-outline', 'Choose the file', 'Locked PDFs are fine. We ask for the password.'],
  ['checkmark-circle-outline', 'Check what we read', 'The bank, the last four digits, the balance and each transaction.'],
  ['wallet-outline', 'See it here', 'With the date its balance is from.'],
] as const;

/** The screen before there is any account. */
export function FirstAccount({ onImport, onByHand }: { onImport: () => void; onByHand: () => void }) {
  return (
    <HeroPanel>
      <HeroText maxFontSizeMultiplier={BIG_TEXT_MAX_SCALE} type="numberM" tone="text" accessibilityRole="header">Add your first account from a statement</HeroText>
      <HeroText style={styles.line}>Choose a PDF or CSV from your bank. We read what we can and ask you to check the rest.</HeroText>
      <HeroButton label="Import a statement" onPress={onImport} />
      <HeroLink label="Add an account by hand" onPress={onByHand} />
      <View style={styles.steps}>
        {STEPS.map(([icon, title, text]) => (
          <View key={title} accessible accessibilityLabel={`${title}. ${text}`} style={styles.step}>
            <Ionicons name={icon} size={20} color={FLOW_TONES.mid} />
            <View style={styles.grow}>
              <HeroText type="labelM" tone="text">{title}</HeroText>
              <HeroText type="bodyS" tone="soft">{text}</HeroText>
            </View>
          </View>
        ))}
      </View>
    </HeroPanel>
  );
}

const styles = StyleSheet.create({
  line: { marginTop: spacing.sm },
  steps: { gap: spacing.ms, marginTop: spacing.sm, paddingTop: spacing.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: FLOW_TONES.divider },
  step: { flexDirection: 'row', gap: spacing.ms },
  grow: { flex: 1 },
});
