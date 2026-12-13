import Ionicons from '@expo/vector-icons/Ionicons';
import { StyleSheet, Text, View } from 'react-native';
import type { BankInfo } from '../types';
import { MerchantLogo } from './MerchantLogo';

/** "https://www.samplebank.example/x" to "samplebank.example". */
function domainOf(websiteUrl: string | null): string | null {
  return /^https?:\/\/(?:www\.)?([^/:?#]+)/i.exec(websiteUrl ?? '')?.[1].toLowerCase() ?? null;
}

/**
 * A bank's logo, asked for by the web address in the server's bank list and never by its name. Its
 * initials on its own colour take over when there is no address, no picture, or no answer in time.
 * The server's "not known" bank has no initials (BankRegistry), so it gets a plain building, as on web.
 */
export function BankLogo({ bank, size = 40 }: { bank: BankInfo; size?: number }) {
  const name = bank.officialName ?? bank.shortName;
  const box = [styles.box, { width: size, height: size, backgroundColor: bank.colorHex }];
  if (!bank.officialName && !bank.initials) {
    return (
      <View testID="bank-unknown" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={box}>
        <Ionicons name="business" size={size * 0.5} color="#FFFFFF" />
      </View>
    );
  }
  return (
    <MerchantLogo
      merchant={name}
      domain={bank.officialName ? domainOf(bank.websiteUrl) : null}
      size={size}
      fallback={
        <View accessibilityLabel={name} style={box}>
          <Text style={[styles.initials, { fontSize: size * 0.34 }]} maxFontSizeMultiplier={1}>{bank.initials}</Text>
        </View>
      }
    />
  );
}

const styles = StyleSheet.create({
  box: { borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  initials: { fontWeight: '700', color: '#FFFFFF' },
});
