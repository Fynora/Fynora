import { describe, it, expect } from 'vitest';
import {
  RELATIONSHIP_GROUPS, relationshipCategory, relationshipHelper, relationshipLabel, isFamilyTag, shownRelationship,
  type Relationship,
} from './relationships';

// The server's PersonRelationship, in its order (V349's CHECK lists the same).
const SERVER_ORDER: Relationship[] = [
  'SPOUSE', 'PARENT', 'CHILD', 'SIBLING', 'RELATIVE', 'FRIEND', 'FLATMATE', 'COLLEAGUE', 'LANDLORD', 'TUTOR',
  'DOCTOR', 'COOK', 'MAID', 'DRIVER', 'GARDENER', 'WATCHMAN', 'DHOBI', 'OTHER',
];

describe('relationships', () => {
  it('lists every tag the server knows exactly once, grouped as the spec groups them', () => {
    expect(RELATIONSHIP_GROUPS.map((g) => g.title)).toEqual(['Family', 'Shared money', 'Service', 'Other']);
    expect(RELATIONSHIP_GROUPS.flatMap((g) => g.tags)).toEqual(SERVER_ORDER);
  });

  it('reads each tag as a person would', () => {
    expect(relationshipLabel('COOK')).toBe('Cook');
    expect(relationshipLabel('DHOBI')).toBe('Dhobi');
    expect(relationshipLabel('FLATMATE')).toBe('Flatmate');
  });

  it('names the category only for a service tag', () => {
    for (const t of ['COOK', 'MAID', 'DRIVER', 'GARDENER', 'WATCHMAN', 'DHOBI'] as Relationship[]) {
      expect(relationshipCategory(t)).toBe('Household help');
    }
    expect(relationshipCategory('LANDLORD')).toBe('Rent');
    expect(relationshipCategory('TUTOR')).toBe('Education');
    expect(relationshipCategory('DOCTOR')).toBe('Health');
    for (const t of ['SPOUSE', 'RELATIVE', 'FRIEND', 'COLLEAGUE', 'OTHER'] as Relationship[]) {
      expect(relationshipCategory(t)).toBeNull();
    }
  });

  it('knows the family tags', () => {
    expect(SERVER_ORDER.filter(isFamilyTag)).toEqual(['SPOUSE', 'PARENT', 'CHILD', 'SIBLING', 'RELATIVE']);
  });

  it('says what the tag does: the category for service, no loan questions for family, nothing otherwise', () => {
    expect(relationshipHelper('COOK', 'Sample Cook')).toBe('Payments to Sample Cook file as Household help.');
    expect(relationshipHelper('SPOUSE', 'Sample Cook')).toBe("Fynora doesn't ask whether money with family is a loan.");
    expect(relationshipHelper('FRIEND', 'Sample Cook')).toBeNull();
    expect(relationshipHelper('OTHER', 'Sample Cook')).toBeNull();
    expect(relationshipHelper(null, 'Sample Cook')).toBeNull();
  });

  it('shows Relative for someone marked family before tags, and the tag when there is one', () => {
    expect(shownRelationship({ family: true })).toBe('RELATIVE');
    expect(shownRelationship({ family: true, relationship: null })).toBe('RELATIVE');
    expect(shownRelationship({ family: true, relationship: 'PARENT' })).toBe('PARENT');
    expect(shownRelationship({ family: false, relationship: 'COOK' })).toBe('COOK');
    expect(shownRelationship({ family: false })).toBeNull();
  });
});
