/**
 * Who a person is to the user (docs/superpowers/specs/2026-11-28-people-relationships-design.md §4,
 * decided by Sid 2026-11-28). The same as the web app's lib/relationships.ts. Mirrors the server's PersonRelationship: same values, same order, same
 * groups, same category per service tag. A family tag means what the Family switch always meant; a
 * service tag also files the person's money-out payments into its category.
 */
export type Relationship =
  | 'SPOUSE' | 'PARENT' | 'CHILD' | 'SIBLING' | 'RELATIVE'
  | 'FRIEND' | 'FLATMATE' | 'COLLEAGUE'
  | 'LANDLORD' | 'TUTOR' | 'DOCTOR' | 'COOK' | 'MAID' | 'DRIVER' | 'GARDENER' | 'WATCHMAN' | 'DHOBI'
  | 'OTHER';

const FAMILY: Relationship[] = ['SPOUSE', 'PARENT', 'CHILD', 'SIBLING', 'RELATIVE'];

export const RELATIONSHIP_GROUPS: { title: string; tags: Relationship[] }[] = [
  { title: 'Family', tags: FAMILY },
  { title: 'Shared money', tags: ['FRIEND', 'FLATMATE', 'COLLEAGUE'] },
  { title: 'Service', tags: ['LANDLORD', 'TUTOR', 'DOCTOR', 'COOK', 'MAID', 'DRIVER', 'GARDENER', 'WATCHMAN', 'DHOBI'] },
  { title: 'Other', tags: ['OTHER'] },
];

const HOUSEHOLD_HELP = 'Household help';
const CATEGORY: Partial<Record<Relationship, string>> = {
  LANDLORD: 'Rent', TUTOR: 'Education', DOCTOR: 'Health',
  COOK: HOUSEHOLD_HELP, MAID: HOUSEHOLD_HELP, DRIVER: HOUSEHOLD_HELP,
  GARDENER: HOUSEHOLD_HELP, WATCHMAN: HOUSEHOLD_HELP, DHOBI: HOUSEHOLD_HELP,
};

/** The tag as a person reads it: "Cook", "Landlord". */
export function relationshipLabel(tag: Relationship): string {
  return tag.charAt(0) + tag.slice(1).toLowerCase();
}

/** The category a service tag files its person's money-out payments into; null for any other tag. */
export function relationshipCategory(tag: Relationship): string | null {
  return CATEGORY[tag] ?? null;
}

export function isFamilyTag(tag: Relationship): boolean {
  return FAMILY.includes(tag);
}

/** The line under the picker (spec §5.1): a service tag names its category, a family tag says it is
 *  never asked about as a loan, any other tag (or none) says nothing. */
export function relationshipHelper(tag: Relationship | null, name: string): string | null {
  if (!tag) return null;
  const category = relationshipCategory(tag);
  if (category) return `Payments to ${name} file as ${category}.`;
  if (isFamilyTag(tag)) return "Fynora doesn't ask whether money with family is a loan.";
  return null;
}

/** The tag to show. Someone marked family before tags, by a server that sends no tag, shows as
 *  Relative: what the server itself made of them (V349). */
export function shownRelationship(person: { family: boolean; relationship?: Relationship | null }): Relationship | null {
  return person.relationship ?? (person.family ? 'RELATIVE' : null);
}
