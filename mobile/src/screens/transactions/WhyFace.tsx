import { StyleSheet, Text, View } from 'react-native';
import type { UseQueryResult } from '@tanstack/react-query';
import type { CategoryOption } from '../../api/endpoints';
import { CategoryTile } from '../../components/CategoryTile';
import { LoadFailed } from '../../components/LoadFailed';
import { FaceBody, SheetButton } from '../../components/sheet/SheetParts';
import { SkeletonGroup, SkeletonLines } from '../../components/skeletons/Skeletons';
import { spacing, typography, useTheme } from '../../theme';
import type { TransactionExplanation } from '../../types';
import { Evidence, Part } from './Parts';
import type { PaymentTools } from './paymentTools';

/** Why a payment has the category it has. */
export function WhyFace({ tools: { payment: t, busy, go }, category, why }: {
  tools: PaymentTools; category: CategoryOption | undefined; why: UseQueryResult<TransactionExplanation>;
}) {
  const c = useTheme();
  return (
    <FaceBody>
      <View style={styles.category}>
        <CategoryTile icon={category?.icon ?? 'tag'} color={category?.color ?? 'gray'} size={40} />
        <Text style={[typography.labelM, styles.grow, { color: c.ink }]}>{t.categoryName || 'No category'}</Text>
      </View>
      {why.data ? (
        <Part>
          <Text style={[typography.bodyM, { color: c.ink }]}>{why.data.summary}</Text>
          <Evidence lines={why.data.evidence} />
          {why.data.confidence != null ? <Text style={[typography.bodyS, { color: c.mutedInk }]}>{`${why.data.confidence}% confidence`}</Text> : null}
        </Part>
      ) : why.isFetching ? <SkeletonGroup><SkeletonLines /></SkeletonGroup> : <LoadFailed message="Couldn't load why." onRetry={() => void why.refetch()} />}
      <SheetButton icon="pricetag-outline" label="Change category" disabled={busy} onPress={() => go('category')} />
    </FaceBody>
  );
}

const styles = StyleSheet.create({
  category: { flexDirection: 'row', alignItems: 'center', gap: spacing.ms },
  grow: { flex: 1 },
});
