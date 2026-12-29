import { describe, expect, it } from 'vitest';
import { suggestCategoryLook } from './suggestCategoryLook';
import { COLOR_HEX, ICON_GROUPS } from './categoryIcons';

describe('suggestCategoryLook', () => {
  it('reads whole words, never parts of one', () => {
    expect(suggestCategoryLook('Cat food').icon).toBe('cat');
    expect(suggestCategoryLook('Education').icon).toBe('graduation-cap'); // not 'cat'
    expect(suggestCategoryLook('Carpet')).toEqual({ icon: 'tag', color: 'gray' });
  });

  it('goes by the first word it knows, with the colour of that icon’s group', () => {
    expect(suggestCategoryLook('petrol')).toEqual({ icon: 'fuel', color: 'blue' });
    expect(suggestCategoryLook('My dog and the cat').icon).toBe('dog');
    expect(suggestCategoryLook('Coffee')).toEqual({ icon: 'coffee', color: 'orange' });
  });

  it('takes one and many alike, in any capitals and with any punctuation', () => {
    for (const name of ['dogs', 'DOG', '  dog  ', 'dog’s', 'dog/park', 'dog,']) expect(suggestCategoryLook(name).icon).toBe('dog');
    expect(suggestCategoryLook('TV').icon).toBe('tv');
    expect(suggestCategoryLook('Glasses').icon).toBe('glasses');
    expect(suggestCategoryLook('Bus').icon).toBe('bus');
  });

  it('knows everyday names people here use', () => {
    const icons = ['Medical', 'Auto', 'Rickshaw', 'Wi-Fi', 'Spa', 'Room rent', 'Kirana store', 'Maid salary', 'Tea stall', 'SIP']
      .map((name) => suggestCategoryLook(name).icon);
    expect(icons).toEqual([
      'heart-pulse', 'car-front', 'car-front', 'wifi', 'scissors', 'home', 'shopping-basket', 'spray-can', 'coffee', 'sprout',
    ]);
  });

  it('has a plain tag for what it does not know', () => {
    for (const name of ['Zzyzx', '', '   ', '123', 'चाय', '☕', 'constructor']) {
      expect(suggestCategoryLook(name), name).toEqual({ icon: 'tag', color: 'gray' });
    }
  });

  it('can reach every icon in the box, each with a colour the app has', () => {
    for (const icon of ICON_GROUPS.flatMap((g) => g.icons)) {
      const look = suggestCategoryLook(icon === 'tag' ? 'other' : WORD[icon] ?? icon);
      expect(look.icon, icon).toBe(icon);
      expect(COLOR_HEX).toHaveProperty(look.color);
    }
  });
});

/** A word for the icons whose own name is not one. */
const WORD: Record<string, string> = {
  utensils: 'dinner', cookie: 'biscuit', 'ice-cream-cone': 'dessert', 'cake-slice': 'bakery', 'shopping-basket': 'groceries',
  zap: 'electricity', droplets: 'water', flame: 'gas', smartphone: 'mobile', sofa: 'furniture', 'washing-machine': 'laundry',
  wrench: 'plumber', 'spray-can': 'cleaning', lightbulb: 'light', 'car-front': 'taxi', 'train-front': 'metro',
  'square-parking': 'parking', luggage: 'holiday', 'tree-palm': 'beach', 'map-pin': 'outing', 'shopping-bag': 'shopping',
  footprints: 'shoes', gem: 'jewellery', scissors: 'salon', sparkles: 'makeup', 'heart-pulse': 'hospital', pill: 'medicine',
  stethoscope: 'doctor', dumbbell: 'gym', users: 'friends', 'heart-handshake': 'family', 'paw-print': 'vet', 'flower-2': 'garden',
  clapperboard: 'movie', 'gamepad-2': 'gaming', volleyball: 'cricket', trophy: 'hobby', 'party-popper': 'wedding',
  'book-open': 'books', 'graduation-cap': 'school', pencil: 'stationery', banknote: 'cash', 'piggy-bank': 'piggy',
  sprout: 'sip', landmark: 'loan', 'credit-card': 'credit', percent: 'charges', receipt: 'gst', shield: 'policy',
  briefcase: 'office', 'building-2': 'apartment', 'hand-heart': 'charity', 'undo-2': 'refund', 'arrow-left-right': 'transfer',
  star: 'special', globe: 'online',
};
