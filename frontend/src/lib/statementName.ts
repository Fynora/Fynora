/**
 * Fynora's name for a saved statement (the server's StatementName): "Axis Credit Card ••1234" over
 * "Nov 2026 statement". The server works it out on every read and sends it as displayTitle and
 * displaySubtitle; fileName stays the name the file was uploaded with.
 *
 * Both are null when the server has no account to name the statement by, and an older server sends
 * neither, so every caller falls back to the uploaded name rather than showing a blank line.
 */
export interface NamedStatement {
  displayTitle?: string | null;
  displaySubtitle?: string | null;
  fileName?: string | null;
}

export function statementTitle(s: NamedStatement): string {
  return s.displayTitle?.trim() || s.fileName?.trim() || 'Statement';
}

/** The second line, only alongside Fynora's own title: an uploaded file name has no second line. */
export function statementSubtitle(s: NamedStatement): string | null {
  if (!s.displayTitle?.trim()) return null;
  return s.displaySubtitle?.trim() || null;
}

/**
 * What a screen reader should say. "••1234" read aloud is "bullet bullet one two three four", so
 * the masked digits are spoken as "ending 1234", the way the apps already speak a card number.
 */
export function spokenStatementTitle(title: string): string {
  return title.replace(/\u2022{2}\s?(\d+)/g, 'ending $1');
}
