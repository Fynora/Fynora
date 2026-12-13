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
 */
export function BankLogo({ bank, size = 40 }: { bank: BankInfo; size?: number }) {
  const name = bank.officialName ?? bank.shortName;
  return (
    <MerchantLogo
      merchant={name}
      domain={bank.officialName ? domainOf(bank.websiteUrl) : null}
      size={size}
      fallback={
        <View accessibilityLabel={name} style={[styles.box, { width: size, height: size, backgroundColor: bank.colorHex }]}>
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
