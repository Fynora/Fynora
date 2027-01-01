export interface CategoryLook { icon: string; color: string }

const PLAIN: CategoryLook = { icon: 'tag', color: 'gray' };

/** Words for each icon, in the order of ICON_GROUPS, with the colour each group suggests. */
const WORDS: [color: string, icons: Record<string, string>][] = [
  ['orange', {
    utensils: 'food dining restaurant meal dinner lunch eating', coffee: 'coffee cafe tea chai', cookie: 'snack cookie biscuit namkeen',
    pizza: 'pizza burger', sandwich: 'breakfast sandwich tiffin', soup: 'soup mess canteen', 'ice-cream-cone': 'dessert ice cream',
    'cake-slice': 'cake bakery birthday sweets mithai', wine: 'drinks wine bar alcohol beer', apple: 'apple fruit vegetables sabzi',
    milk: 'milk dairy', 'shopping-basket': 'grocery groceries kirana supermarket',
  }],
  ['yellow', {
    home: 'home house rent', zap: 'electricity power bill utility utilities', droplets: 'water', flame: 'gas cylinder',
    wifi: 'wifi wi internet broadband', smartphone: 'phone mobile recharge', tv: 'tv television subscription streaming ott',
    sofa: 'furniture furnishing sofa', 'washing-machine': 'laundry dhobi ironing', wrench: 'repair plumber electrician maintenance',
    'spray-can': 'cleaning cleaner maid', key: 'key deposit', lightbulb: 'light lighting idea',
  }],
  ['blue', {
    'car-front': 'car cab taxi auto rickshaw', bike: 'bike scooter bicycle cycle', bus: 'bus', 'train-front': 'train metro railway',
    fuel: 'fuel petrol diesel cng', 'square-parking': 'parking toll fastag', plane: 'plane flight travel airport', hotel: 'hotel stay',
    luggage: 'trip holiday vacation luggage', 'tree-palm': 'beach goa', 'map-pin': 'outing place',
  }],
  ['pink', {
    'shopping-bag': 'shopping', shirt: 'clothes clothing fashion shirt', footprints: 'shoes footwear', watch: 'watch watches',
    gem: 'jewellery jewelry gold', glasses: 'glasses spectacles', laptop: 'electronics laptop computer gadget',
    headphones: 'headphones audio', gift: 'gift present', scissors: 'hair salon haircut parlour spa', sparkles: 'beauty makeup skincare',
  }],
  ['red', {
    'heart-pulse': 'health hospital medical', pill: 'medicine pharmacy pill', stethoscope: 'doctor clinic dentist', dumbbell: 'gym fitness yoga',
    baby: 'baby babies child children kids diaper', users: 'people friends', 'heart-handshake': 'family families parents mum mom dad',
    dog: 'dog', cat: 'cat', 'paw-print': 'pet vet', 'flower-2': 'garden gardening flowers plants',
  }],
  ['magenta', {
    clapperboard: 'movie film cinema', 'gamepad-2': 'game gaming', music: 'music concert', ticket: 'ticket event show',
    volleyball: 'sport cricket football', trophy: 'hobby hobbies', camera: 'camera photo photography',
    'party-popper': 'party parties wedding festival diwali', 'book-open': 'book reading',
    'graduation-cap': 'education school college tuition fees course', pencil: 'stationery pencil',
  }],
  ['green', {
    banknote: 'cash atm', coins: 'savings coins', 'piggy-bank': 'piggy saving', sprout: 'investment investing sip mutual fund stocks',
    landmark: 'loan emi bank', 'credit-card': 'credit card', percent: 'charge interest', receipt: 'tax taxes gst',
    shield: 'insurance policy policies', briefcase: 'work office business salary', 'building-2': 'society societies apartment',
    'hand-heart': 'donation charity charities temple', 'undo-2': 'refund', 'arrow-left-right': 'transfer', star: 'special',
    globe: 'online website',
  }],
];

const LOOKS = new Map<string, CategoryLook>();
for (const [color, icons] of WORDS) {
  for (const [icon, words] of Object.entries(icons)) {
    for (const word of words.split(' ')) if (!LOOKS.has(word)) LOOKS.set(word, { icon, color });
  }
}

/** An icon and colour for a new category's name: the first word it knows, or a plain grey tag. */
export function suggestCategoryLook(name: string): CategoryLook {
  for (const word of name.toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u)) {
    const look = LOOKS.get(word) ?? LOOKS.get(`${word}s`) ?? (word.endsWith('s') ? LOOKS.get(word.slice(0, -1)) : undefined);
    if (look) return look;
  }
  return PLAIN;
}
