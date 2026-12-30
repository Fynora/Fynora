import { useState, type ComponentProps } from 'react';
import { Pressable, StyleSheet, Text, View, type TextInputProps } from 'react-native';
import { TextInput } from './TextInput';
import { radius, spacing, useTheme } from '../theme';

interface Props extends Omit<TextInputProps, 'style' | 'secureTextEntry'> {
  label: string;
  value: string;
  onChangeText: (v: string) => void;
  /** Renders the show/hide toggle -- the mobile counterpart of the web's PasswordInput component. */
  secure?: boolean;
  /** Shown in danger color beneath the field. Space is always reserved so typing doesn't reflow. */
  error?: string | null;
  /** Non-editable text rendered inside the field's left edge, e.g. the "+91" dial-code prefix. */
  prefix?: string;
  /** Shows "Clear" at the end of a field that has something in it. */
  onClear?: () => void;
  /** To move the focus here. */
  ref?: ComponentProps<typeof TextInput>['ref'];
}

export function TextField({ label, value, onChangeText, secure = false, error, prefix, onClear, ...rest }: Props) {
  const c = useTheme();
  const [revealed, setRevealed] = useState(false);

  return (
    <View style={styles.wrap}>
      <Text style={[styles.label, { color: c.muted }]}>{label}</Text>
      <View
        style={[
          styles.inputRow,
          { backgroundColor: c.inputBg, borderColor: error ? c.danger : c.border },
        ]}
      >
        {prefix ? <Text style={[styles.prefix, { color: c.ink, borderRightColor: c.border }]}>{prefix}</Text> : null}
        <TextInput
          value={value}
          onChangeText={onChangeText}
          secureTextEntry={secure && !revealed}
          placeholderTextColor={c.muted}
          style={[styles.input, { color: c.ink }]}
          // The visible <Text> above is a sibling, not a linked <label> -- React Native has no
          // htmlFor. Without this the field announces as an unnamed "text field", and a form of
          // them is indistinguishable by ear. Overridable via ...rest for the rare field whose
          // spoken name should differ from its printed one.
          accessibilityLabel={label}
          {...rest}
        />
        {onClear && value ? (
          <Pressable onPress={onClear} style={styles.clear} accessibilityRole="button" accessibilityLabel={`Clear ${label}`}>
            <Text style={[styles.toggle, { color: c.primary }]}>Clear</Text>
          </Pressable>
        ) : null}
        {secure ? (
          <Pressable
            onPress={() => setRevealed((r) => !r)}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={revealed ? 'Hide password' : 'Show password'}
          >
            <Text style={[styles.toggle, { color: c.primary }]}>{revealed ? 'Hide' : 'Show'}</Text>
          </Pressable>
        ) : null}
      </View>
      {/* Fixed-height slot so showing an error doesn't shift everything below it -- same idea as
          the web form's `h-3.5` error paragraphs. */}
      <Text style={[styles.error, { color: c.dangerInk }]}>
        {error ?? ''}
      </Text>
    </View>
  );
}

/** The words above a box, for a field that is not a `TextField` and stands among them. */
export const textFieldLabel = { fontSize: 12, fontWeight: '500', marginBottom: 6 } as const;

const styles = StyleSheet.create({
  wrap: {
    marginBottom: spacing.xs,
  },
  label: textFieldLabel,
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: radius.md,
    paddingHorizontal: 12,
    minHeight: 48,
  },
  prefix: {
    fontSize: 15,
    paddingRight: 8,
    marginRight: 8,
    borderRightWidth: 1,
  },
  input: {
    flex: 1,
    fontSize: 15,
    paddingVertical: 12,
  },
  toggle: {
    fontSize: 13,
    fontWeight: '600',
    paddingLeft: 8,
  },
  clear: { minHeight: 44, justifyContent: 'center' },
  error: {
    fontSize: 11,
    minHeight: 16,
    marginTop: 2,
  },
});
