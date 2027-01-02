import { StyleSheet, Text, View } from 'react-native';
import type { CategoryScope } from '../../api/endpoints';
import { FaceBody, SheetButton } from '../../components/sheet/SheetParts';
import { tagWords, type ScopeQuestion } from '../../lib/askCategoryScope';
import { spacing, typography, useTheme } from '../../theme';

export const scopeHeading = (q: ScopeQuestion, category: string) => (q.kind === 'tag' ? tagWords(q).heading : `${category} for which payments?`);

/** Which payments a new category is for. Nothing is saved before an answer. */
export function ScopeFace({ question: q, busy, onAnswer, onTagOff }: {
  question: ScopeQuestion; busy: boolean; onAnswer: (scope: CategoryScope) => void; onTagOff: () => void;
}) {
  const c = useTheme();
  const words = [typography.bodyM, { color: c.ink }];
  if (q.kind === 'tag') {
    const { yes, no } = tagWords(q);
    return (
      <FaceBody>
        <Text style={words}>{yes}</Text>
        <Text style={words}>{no}</Text>
        <View style={styles.buttons}>
          <SheetButton main icon="checkmark" label="Yes" disabled={busy} onPress={() => onAnswer('ONLY_THIS')} />
          <SheetButton icon="close" label="No" disabled={busy} onPress={onTagOff} />
        </View>
      </FaceBody>
    );
  }
  const { similar, keptByUser } = q;
  return (
    <FaceBody>
      <Text style={words}>{`${similar} other ${similar === 1 ? 'payment' : 'payments'} with the same person or business can change too.`}</Text>
      {keptByUser > 0 ? (
        <Text style={[typography.bodyM, { color: c.mutedInk }]}>{`${keptByUser} you sorted yourself will stay as ${keptByUser === 1 ? 'it is' : 'they are'}.`}</Text>
      ) : null}
      <View style={styles.buttons}>
        <SheetButton main icon="document-outline" label="Only this one" disabled={busy} onPress={() => onAnswer('ONLY_THIS')} />
        <SheetButton icon="documents-outline" label={`All ${similar + 1}, and future ones`} disabled={busy} onPress={() => onAnswer('SIMILAR')} />
      </View>
    </FaceBody>
  );
}

const styles = StyleSheet.create({ buttons: { gap: spacing.sm, marginTop: spacing.sm } });
