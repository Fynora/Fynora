import { readFileSync } from 'fs';
import { join } from 'path';
import { COLOR_HEX, ICON_NAMES, categoryInk, categoryTile, colorHexFor, iconNameFor } from './categoryIcons';
import { dark, light } from '../theme/palette';

/** The server's own list. A token this app does not know would be drawn as a grey tag. */
const palette = readFileSync(
  join(__dirname, '../../../backend/src/main/java/com/finora/util/CategoryPalette.java'), 'utf8',
);
const listed = (constant: string) => {
  const from = palette.indexOf(`Map<String, String> ${constant};`);
  const block = palette.slice(from, palette.indexOf(`${constant} = `, from));
  return Object.fromEntries([...block.matchAll(/temp\.put\("([^"]+)", "([^"]+)"\)/g)].map((m) => [m[1], m[2]]));
};

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

describe('category icons and colours', () => {
  it('are the same as the server’s', () => {
    const icons = Object.keys(listed('ICONS'));
    expect(icons).toHaveLength(93);
    expect(Object.keys(ICON_NAMES).sort()).toEqual(icons.sort());
    expect(Object.keys(listed('COLORS'))).toHaveLength(18);
    expect(COLOR_HEX).toEqual(listed('COLORS'));
  });

  it('all exist in the installed icon font', () => {
    const glyphs = jest.requireActual('@expo/vector-icons/build/vendor/react-native-vector-icons/glyphmaps/Ionicons.json');
    expect(Object.values(ICON_NAMES).filter((name) => !(name in glyphs))).toEqual([]);
  });

  it('fall back to the plain tag and grey', () => {
    expect(iconNameFor('from-a-newer-server')).toBe('pricetag-outline');
    expect(colorHexFor('from-a-newer-server')).toBe('#6b7280');
  });

  it.each(Object.keys(COLOR_HEX))('%s can be told from the card in both themes', (token) => {
    expect(categoryInk(token, light)).toBe(COLOR_HEX[token]);
    expect(contrast(categoryInk(token, light), light.card)).toBeGreaterThanOrEqual(3);
    expect(contrast(categoryInk(token, dark), dark.card)).toBeGreaterThanOrEqual(3);
  });

  it.each(Object.keys(COLOR_HEX))('keeps %s readable on its own pale tile', (token) => {
    for (const on of [light, dark, 'hero'] as const) {
      const { ink, tile } = categoryTile(token, on);
      expect(contrast(ink, tile)).toBeGreaterThanOrEqual(3);
    }
  });
});
