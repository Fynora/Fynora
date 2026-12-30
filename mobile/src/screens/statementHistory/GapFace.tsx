import { Text, View } from 'react-native';
import { money } from '../../lib/statementRows';
import type { GapEntry } from '../../lib/statementScreen';
import { typography, useTheme } from '../../theme';
import { FaceBody, Line, SheetButton } from '../../components/sheet/SheetParts';

/** Days no statement covers. It never says one is missing: there may have been nothing to import. */
export function GapFace({ entry: { gap, group }, onImport }: { entry: GapEntry; onImport: () => void }) {
  const c = useTheme();
  // An amount due is not a balance, so a card has none to compare.
  const balances = group.accountType !== 'CREDIT_CARD' && gap.before !== null && gap.after !== null ? { before: gap.before, after: gap.after } : null;
  return (
    <FaceBody>
      <Text style={[typography.bodyM, { color: c.ink }]}>Nothing you imported covers these days, so transactions from those days may not be in your totals.</Text>
      {balances ? (
        <View>
          <Line label="Balance before" value={money(balances.before)} />
          <Line label="Balance after" value={money(balances.after)} />
          <Line strong label="Difference" value={money(Math.abs(Math.round((balances.after - balances.before) * 100)) / 100)} />
        </View>
      ) : null}
      <SheetButton main icon="cloud-upload-outline" label="Import a statement for these days" onPress={onImport} />
    </FaceBody>
  );
}
