const TITLES = new Set(['mr', 'mrs', 'ms', 'miss', 'dr', 'shri', 'smt']);
/** The longest word that fits on one line of the welcome on the narrowest phones. */
const LONGEST = 16;

/**
 * The first name to greet someone by, or null when the account has none worth showing.
 *
 * Not simply the first word. When Google or Apple gives no usable name, the server saves the email
 * address as the name (AuthService.sanitizeOAuthDisplayName), and "Welcome, asha@example.com" is
 * worse than no name. Initials ("A. Verma", "AK Verma") and very long words give null too.
 */
export function firstNameOf(fullName: string | null | undefined): string | null {
  if (!fullName || fullName.includes('@')) return null;
  const words = fullName.trim().split(/\s+/).filter((word) => !TITLES.has(word.replace(/\.$/, '').toLowerCase()));
  const first = words[0];
  if (!first || first.length < 2 || first.length > LONGEST || first.includes('.')) return null;

  const shouted = isUpper(first);
  // Two capitals are initials, unless the whole name is in capitals, where "OM" may be a name.
  if (shouted && first.length === 2 && !isUpper(words.join(''))) return null;
  const plain = first === first.toLowerCase();
  return shouted || plain ? first.toLowerCase().replace(/(^|['-])\p{L}/gu, (letter) => letter.toUpperCase()) : first;
}

function isUpper(text: string): boolean {
  return text === text.toUpperCase() && text !== text.toLowerCase();
}
