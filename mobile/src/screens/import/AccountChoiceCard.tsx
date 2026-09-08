import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Card, SectionHeading } from '../../components/Card';
import { fmtCurrency } from '../../lib/format';
import type { NewAccountForm } from '../../lib/importPayload';
import { radius, spacing, useTheme } from '../../theme';
import type { Account } from '../../types';

type AccountChoice = 'existing' | 'new';

/**
 * "File into" -- an existing-vs-new account picker plus the new-account detail fields.
 *
 * Extracted from ImportScreen's single-account review step so the multi-account review step (one
 * of these per detected `StagedAccountSection`) renders pixel-identical markup rather than a
 * second, hand-copied version that can drift out of sync with the first. Mirrors
 * frontend/src/pages/Import.tsx's own `AccountChoiceFields`, shared the same way for the same
 * reason.
 */
interface Props {
  existingAccounts: Account[];
  accountsUnavailable: boolean;
  accountChoice: AccountChoice;
  onChooseAccountChoice: (choice: AccountChoice) => void;
  selectedAccountId: string;
  onSelectAccountId: (id: string) => void;
  accountForm: NewAccountForm;
  onChangeAccountForm: (patch: Partial<NewAccountForm>) => void;
}

export function AccountChoiceCard({
  existingAccounts,
  accountsUnavailable,
  accountChoice,
  onChooseAccountChoice,
  selectedAccountId,
  onSelectAccountId,
  accountForm,
  onChangeAccountForm,
}: Props) {
  const c = useTheme();
  return (
    <Card style={styles.section}>
      <SectionHeading title="File into" />
      <View style={styles.choiceRow}>
        {(['existing', 'new'] as AccountChoice[]).map((choice) => {
          const disabled = choice === 'existing' && existingAccounts.length === 0;
          const active = accountChoice === choice;
          return (
            <Pressable
              key={choice}
              disabled={disabled}
              onPress={() => onChooseAccountChoice(choice)}
              accessibilityRole="button"
              accessibilityState={{ selected: active, disabled }}
              style={[
                styles.choiceChip,
                { borderColor: active ? c.primary : c.border, backgroundColor: active ? c.primaryLight : 'transparent' },
                disabled && styles.choiceDisabled,
              ]}
            >
              <Text style={[styles.choiceText, { color: active ? c.primary : c.muted }]}>
                {choice === 'existing' ? 'An existing account' : 'A new account'}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {accountsUnavailable ? (
        <Text style={[styles.helpText, { color: c.danger }]}>
          Couldn&apos;t load your existing accounts, so this can only be filed as a new one. If
          this statement belongs to an account you already have, go back and retry rather than
          importing it here — filing it as new would split that account&apos;s history.
        </Text>
      ) : null}

      {accountChoice === 'existing' ? (
        existingAccounts.map((a) => {
          const active = a.id === selectedAccountId;
          return (
            <Pressable
              key={a.id}
              onPress={() => onSelectAccountId(a.id)}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              style={[styles.accountRow, { borderColor: active ? c.primary : c.border }]}
            >
              <Text style={[styles.accountName, { color: c.ink }]} numberOfLines={1}>
                {a.name}
              </Text>
              <Text style={[styles.body, { color: c.muted }]}>{fmtCurrency(a.balance)}</Text>
            </Pressable>
          );
        })
      ) : (
        <View>
          <Text style={[styles.fieldLabel, { color: c.muted }]}>Account name</Text>
          <TextInput
            value={accountForm.name}
            onChangeText={(name) => onChangeAccountForm({ name })}
            placeholder="Imported Account"
            placeholderTextColor={c.muted}
            accessibilityLabel="Account name"
            style={[styles.input, { color: c.ink, borderColor: c.border, backgroundColor: c.inputBg }]}
          />
          <View style={styles.typeRow}>
            {(['SAVINGS', 'CREDIT_CARD', 'WALLET', 'INVESTMENT'] as const).map((t) => {
              const active = accountForm.accountType === t;
              return (
                <Pressable
                  key={t}
                  onPress={() => onChangeAccountForm({ accountType: t })}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  style={[
                    styles.typeChip,
                    { borderColor: active ? c.primary : c.border, backgroundColor: active ? c.primaryLight : 'transparent' },
                  ]}
                >
                  <Text style={[styles.typeText, { color: active ? c.primary : c.muted }]}>
                    {t === 'CREDIT_CARD' ? 'Credit Card' : t.charAt(0) + t.slice(1).toLowerCase()}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  section: { marginBottom: spacing.sm },
  body: { fontSize: 13, lineHeight: 19 },
  helpText: { fontSize: 12, lineHeight: 17 },
  choiceRow: { flexDirection: 'row', gap: spacing.sm, marginBottom: spacing.sm },
  choiceChip: {
    flex: 1,
    borderWidth: 1,
    borderRadius: radius.md,
    paddingHorizontal: 10,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  choiceDisabled: { opacity: 0.4 },
  choiceText: { fontSize: 12, fontWeight: '600', textAlign: 'center' },
  accountRow: {
    borderWidth: 1,
    borderRadius: radius.md,
    padding: 12,
    marginBottom: 6,
    minHeight: 44,
    justifyContent: 'center',
  },
  accountName: { fontSize: 14, fontWeight: '500' },
  fieldLabel: { fontSize: 12, fontWeight: '500', marginBottom: 6 },
  input: {
    borderWidth: 1,
    borderRadius: radius.md,
    paddingHorizontal: 12,
    minHeight: 48,
    fontSize: 15,
  },
  typeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: spacing.sm },
  typeChip: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 14,
    minHeight: 40,
    justifyContent: 'center',
  },
  typeText: { fontSize: 12, fontWeight: '600' },
});
