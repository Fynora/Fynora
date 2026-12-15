import type { ComponentRef, Ref } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Path, Rect } from 'react-native-svg';
import { withSep } from '../../lib/format';
import { paiseLabel, qrModules, type CardContent } from '../../lib/upiPay';
import { fonts } from '../../theme/fonts';

// The card is laid out at a third of its exported size (1080 by 1440), so every point is three
// pixels in the PNG. The QR area is 240 points: 720 pixels, the size a chat app keeps scannable.
const W = 360;
const H = 480;
const QR_AREA = 240;
const QUIET = 4;
// The fixed graphite and cream pair: the card looks the same whatever theme the sender's app is
// in. The QR itself stays pure black on white.
const INK = '#262A33';
const PAPER = '#F4F1EC';
const MUTED = '#5C5F66';

/** The QR's dark modules as one path, one square each, inside a `quiet`-module white border. */
export function qrPath(modules: boolean[][], cell: number, quiet = QUIET): string {
  let d = '';
  modules.forEach((row, r) => row.forEach((dark, c) => {
    if (dark) d += `M${(c + quiet) * cell} ${(r + quiet) * cell}h${cell}v${cell}h-${cell}z`;
  }));
  return d;
}

function cardDate(d: Date): string {
  return withSep(d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }));
}

/**
 * The payment card Ask shares and shows for scanning in person. A fixed size, so the captured PNG
 * is always the same shape; `collapsable={false}` keeps Android from flattening the view the
 * capture needs.
 */
export type CardRef = ComponentRef<typeof View>;

export function PaymentCard({ card, ref }: { card: CardContent; ref?: Ref<CardRef> }) {
  const modules = qrModules(card.url);
  const cell = Math.floor(QR_AREA / (modules.length + QUIET * 2));
  const size = cell * (modules.length + QUIET * 2);
  const what = card.amountPaise == null ? 'amount as agreed' : paiseLabel(card.amountPaise);
  return (
    <View
      ref={ref}
      collapsable={false}
      style={styles.card}
      accessible
      accessibilityRole="image"
      accessibilityLabel={`Payment QR: ${what} to ${card.payeeName}, ${card.upiId}`}
    >
      <View style={styles.top}>
        <Text style={styles.brand}>fynora</Text>
        <Text style={styles.kind}>Payment request</Text>
      </View>
      {card.amountPaise == null
        ? <Text style={styles.agreed}>Amount: as agreed</Text>
        : <Text style={styles.amount}>{paiseLabel(card.amountPaise)}</Text>}
      <Text style={styles.payTo} numberOfLines={2} adjustsFontSizeToFit minimumFontScale={0.6}>{`Pay to ${card.payeeName}`}</Text>
      <Text style={styles.id} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6}>{card.upiId}</Text>
      <View style={styles.qrBox}>
        <Svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
          <Rect x={0} y={0} width={size} height={size} fill="#FFFFFF" />
          <Path testID="payment-qr" d={qrPath(modules, cell)} fill="#000000" />
        </Svg>
      </View>
      <Text style={styles.how}>Scan with a UPI app, or pay to the UPI ID</Text>
      <Text style={styles.check}>Check the name before you pay.</Text>
      <Text style={styles.date}>{cardDate(card.created)}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { width: W, height: H, backgroundColor: PAPER, borderRadius: 16, paddingHorizontal: 24, paddingTop: 20, alignItems: 'center' },
  top: { alignSelf: 'stretch', flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' },
  brand: { fontFamily: fonts.displayBold, fontSize: 15, color: INK },
  kind: { fontFamily: fonts.bodyMedium, fontSize: 10, color: MUTED },
  amount: { fontFamily: fonts.displayBold, fontSize: 32, lineHeight: 38, color: INK, marginTop: 14 },
  agreed: { fontFamily: fonts.displayBold, fontSize: 22, lineHeight: 38, color: INK, marginTop: 14 },
  payTo: { fontFamily: fonts.bodySemibold, fontSize: 15, color: INK, marginTop: 4, textAlign: 'center' },
  id: { fontFamily: fonts.bodyMedium, fontSize: 12, color: MUTED, marginTop: 2 },
  qrBox: { marginTop: 12, backgroundColor: '#FFFFFF' },
  how: { fontFamily: fonts.bodySemibold, fontSize: 12, color: INK, marginTop: 14 },
  check: { fontFamily: fonts.bodyMedium, fontSize: 10, color: MUTED, marginTop: 4 },
  date: { fontFamily: fonts.bodyMedium, fontSize: 9, color: MUTED, marginTop: 'auto', marginBottom: 14 },
});
