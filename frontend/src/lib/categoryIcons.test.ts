import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Tag } from 'lucide-react';
import { COLOR_HEX, COLOR_ORDER, ICON_COMPONENTS, ICON_GROUPS, colorHexFor, iconFor } from './categoryIcons';

/** The server's own list. A token this app does not know would be drawn as a grey tag. */
const palette = readFileSync('../backend/src/main/java/com/finora/util/CategoryPalette.java', 'utf8');
const listed = (constant: string) => {
  const from = palette.indexOf(`Map<String, String> ${constant};`);
  const block = palette.slice(from, palette.indexOf(`${constant} = `, from));
  return Object.fromEntries([...block.matchAll(/temp\.put\("([^"]+)", "([^"]+)"\)/g)].map((m) => [m[1], m[2]]));
};

describe('category icons and colours', () => {
  it('are the same as the server’s', () => {
    const icons = Object.keys(listed('ICONS'));
    expect(icons).toHaveLength(93);
    expect(Object.keys(ICON_COMPONENTS).sort()).toEqual(icons.sort());
    expect(Object.keys(listed('COLORS'))).toHaveLength(18);
    expect(COLOR_HEX).toEqual(listed('COLORS'));
    expect([...COLOR_ORDER].sort()).toEqual(Object.keys(COLOR_HEX).sort());
  });

  it('fall back to the plain tag and grey', () => {
    for (const unknown of ['from-a-newer-server', undefined, null, '']) {
      expect(iconFor(unknown)).toBe(Tag);
      expect(colorHexFor(unknown)).toBe(COLOR_HEX.gray);
    }
  });

  it('are grouped once each, leaving out only the seven a newer icon replaced', () => {
    const grouped = ICON_GROUPS.flatMap((g) => g.icons);
    expect(new Set(grouped).size).toBe(grouped.length);
    expect(Object.keys(ICON_COMPONENTS).filter((i) => !grouped.includes(i)).sort()).toEqual(
      ['arrow-down-circle', 'car', 'film', 'refresh-cw', 'repeat', 'shopping-cart', 'trending-up'],
    );
    expect(grouped.filter((i) => !(i in ICON_COMPONENTS))).toEqual([]);
  });
});
