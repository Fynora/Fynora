import { StyleSheet, Text, View, type StyleProp, type TextStyle } from 'react-native';
import { spokenStatementTitle, statementSubtitle, statementTitle, type NamedStatement } from '../lib/statementName';
import { useTheme } from '../theme';

/**
 * A statement's Fynora name on two lines: "Axis Credit Card ••1234" over "Nov 2026 statement". A
 * screen reader hears "••1234" as "ending 1234". Falls back to the uploaded file name when the server
 * sends no Fynora name.
 */
export function StatementName({
  statement, titleStyle, subtitleStyle, showSubtitle = true, numberOfLines = 2,
}: {
  statement: NamedStatement;
  titleStyle?: StyleProp<TextStyle>;
  subtitleStyle?: StyleProp<TextStyle>;
  /** False where the line below already gives the dates. */
  showSubtitle?: boolean;
  numberOfLines?: number;
}) {
  const c = useTheme();
  const title = statementTitle(statement);
  const subtitle = showSubtitle ? statementSubtitle(statement) : null;
  const spoken = spokenStatementTitle(title);
  return (
    <View accessible accessibilityLabel={subtitle ? `${spoken}, ${subtitle}` : spoken}>
      <Text style={[styles.title, { color: c.ink }, titleStyle]} numberOfLines={numberOfLines}>{title}</Text>
      {subtitle ? (
        <Text style={[styles.subtitle, { color: c.mutedInk }, subtitleStyle]} numberOfLines={1}>{subtitle}</Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  title: { fontSize: 14, fontWeight: '500' },
  subtitle: { fontSize: 13, lineHeight: 18 },
});
