import type { CSSProperties } from 'react';
import type { LucideIcon } from 'lucide-react';
import {
  Tag, Home, ShoppingCart, Utensils, Car, Zap, ShoppingBag, HeartPulse, Film, TrendingUp,
  Percent, Repeat, Users, Landmark, Shield, GraduationCap, RefreshCw, Plane, Gift, PawPrint,
  Sofa, Receipt, Banknote, Briefcase, ArrowDownCircle, Scissors,
  Coffee, Cookie, Pizza, Sandwich, Soup, IceCreamCone, CakeSlice, Wine, Apple, Milk,
  ShoppingBasket, Droplets, Flame, Wifi, Smartphone, Tv, WashingMachine, Wrench, SprayCan, Key,
  Lightbulb, CarFront, Bike, Bus, TrainFront, Fuel, SquareParking, Hotel, Luggage, TreePalm,
  MapPin, Shirt, Footprints, Watch, Gem, Glasses, Laptop, Headphones, Sparkles, Pill, Stethoscope,
  Dumbbell, Baby, HeartHandshake, Dog, Cat, Flower2, Clapperboard, Gamepad2, Music, Ticket,
  Volleyball, Trophy, Camera, PartyPopper, BookOpen, Pencil, Coins, PiggyBank, Sprout, CreditCard,
  Building2, HandHeart, Undo2, ArrowLeftRight, Star, Globe,
} from 'lucide-react';

// Maps the curated icon-token vocabulary CategoryPalette.ICONS defines server-side to already-
// imported lucide-react components -- lucide-react components can't be looked up by string name
// at runtime without importing every one, so this is a small closed map instead. Every default
// category (the V118 migration's backfill) and every user-created one (CategoryPalette's own
// validation) draws its icon token from exactly this set, so nothing here should ever miss.
export const ICON_COMPONENTS: Record<string, LucideIcon> = {
  tag: Tag, home: Home, 'shopping-cart': ShoppingCart, utensils: Utensils, car: Car, zap: Zap,
  'shopping-bag': ShoppingBag, 'heart-pulse': HeartPulse, film: Film, 'trending-up': TrendingUp,
  percent: Percent, repeat: Repeat, users: Users, landmark: Landmark, shield: Shield,
  'graduation-cap': GraduationCap, 'refresh-cw': RefreshCw, plane: Plane, gift: Gift,
  'paw-print': PawPrint, sofa: Sofa, receipt: Receipt, banknote: Banknote, briefcase: Briefcase,
  'arrow-down-circle': ArrowDownCircle, scissors: Scissors,
  coffee: Coffee, cookie: Cookie, pizza: Pizza, sandwich: Sandwich, soup: Soup,
  'ice-cream-cone': IceCreamCone, 'cake-slice': CakeSlice, wine: Wine, apple: Apple, milk: Milk,
  'shopping-basket': ShoppingBasket, droplets: Droplets, flame: Flame, wifi: Wifi,
  smartphone: Smartphone, tv: Tv, 'washing-machine': WashingMachine, wrench: Wrench,
  'spray-can': SprayCan, key: Key, lightbulb: Lightbulb, 'car-front': CarFront, bike: Bike,
  bus: Bus, 'train-front': TrainFront, fuel: Fuel, 'square-parking': SquareParking, hotel: Hotel,
  luggage: Luggage, 'tree-palm': TreePalm, 'map-pin': MapPin, shirt: Shirt, footprints: Footprints,
  watch: Watch, gem: Gem, glasses: Glasses, laptop: Laptop, headphones: Headphones,
  sparkles: Sparkles, pill: Pill, stethoscope: Stethoscope, dumbbell: Dumbbell, baby: Baby,
  'heart-handshake': HeartHandshake, dog: Dog, cat: Cat, 'flower-2': Flower2,
  clapperboard: Clapperboard, 'gamepad-2': Gamepad2, music: Music, ticket: Ticket,
  volleyball: Volleyball, trophy: Trophy, camera: Camera, 'party-popper': PartyPopper,
  'book-open': BookOpen, pencil: Pencil, coins: Coins, 'piggy-bank': PiggyBank, sprout: Sprout,
  'credit-card': CreditCard, 'building-2': Building2, 'hand-heart': HandHeart, 'undo-2': Undo2,
  'arrow-left-right': ArrowLeftRight, star: Star, globe: Globe,
};

// Same hex values as CategoryPalette.COLORS server-side -- the frontend keeps its own copy
// since /categories (and /categories/options) return the color TOKEN, not a CSS-ready hex string.
export const COLOR_HEX: Record<string, string> = {
  gray: '#6b7280', blue: '#2563eb', green: '#16a34a', red: '#dc2626', orange: '#ea580c',
  yellow: '#d97706', purple: '#7c3aed', pink: '#db2777', teal: '#0d9488',
  olive: '#4d7c0f', forest: '#166534', sky: '#0284c7', navy: '#1e40af', indigo: '#4f46e5',
  magenta: '#c026d3', rose: '#be123c', brown: '#92400e', slate: '#334155',
};

/** The icon for a token; the plain tag for one this build does not know. */
export function iconFor(token: string | null | undefined): LucideIcon {
  return ICON_COMPONENTS[token ?? 'tag'] ?? Tag;
}

/** The colour for a token; grey for one this build does not know. */
export function colorHexFor(token: string | null | undefined): string {
  return COLOR_HEX[token ?? 'gray'] ?? COLOR_HEX.gray;
}

/** The order a picker shows them in, neighbours beside each other. The server lists its first nine before the rest. */
export const COLOR_ORDER = [
  'red', 'orange', 'yellow', 'olive', 'green', 'forest', 'teal', 'sky', 'blue',
  'navy', 'indigo', 'purple', 'magenta', 'pink', 'rose', 'brown', 'slate', 'gray',
];

/** The colour as the CSS variable the `.category-*` classes in index.css read. */
export function categoryColor(token: string | null | undefined): CSSProperties {
  return { '--category': colorHexFor(token) } as CSSProperties;
}

/**
 * The icons a new category chooses from, by group. Seven older ones are left out because a newer icon says the
 * same thing (a second car, a second film); a category that already has one keeps it.
 */
export const ICON_GROUPS: { name: string; icons: string[] }[] = [
  {
    name: 'Food and drink',
    icons: [
      'utensils', 'coffee', 'cookie', 'pizza', 'sandwich', 'soup', 'ice-cream-cone', 'cake-slice',
      'wine', 'apple', 'milk', 'shopping-basket',
    ],
  },
  {
    name: 'Home and bills',
    icons: [
      'home', 'zap', 'droplets', 'flame', 'wifi', 'smartphone', 'tv', 'sofa', 'washing-machine',
      'wrench', 'spray-can', 'key', 'lightbulb',
    ],
  },
  {
    name: 'Travel',
    icons: [
      'car-front', 'bike', 'bus', 'train-front', 'fuel', 'square-parking', 'plane', 'hotel',
      'luggage', 'tree-palm', 'map-pin',
    ],
  },
  {
    name: 'Shopping',
    icons: [
      'shopping-bag', 'shirt', 'footprints', 'watch', 'gem', 'glasses', 'laptop', 'headphones',
      'gift', 'scissors', 'sparkles',
    ],
  },
  {
    name: 'Health and family',
    icons: [
      'heart-pulse', 'pill', 'stethoscope', 'dumbbell', 'baby', 'users', 'heart-handshake', 'dog',
      'cat', 'paw-print', 'flower-2',
    ],
  },
  {
    name: 'Fun and learning',
    icons: [
      'clapperboard', 'gamepad-2', 'music', 'ticket', 'volleyball', 'trophy', 'camera',
      'party-popper', 'book-open', 'graduation-cap', 'pencil',
    ],
  },
  {
    name: 'Money and work',
    icons: [
      'banknote', 'coins', 'piggy-bank', 'sprout', 'landmark', 'credit-card', 'percent', 'receipt',
      'shield', 'briefcase', 'building-2', 'hand-heart', 'undo-2', 'arrow-left-right', 'tag',
      'star', 'globe',
    ],
  },
];
