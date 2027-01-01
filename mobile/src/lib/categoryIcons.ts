import type { ComponentProps } from 'react';
import type Ionicons from '@expo/vector-icons/Ionicons';

import { dark, type Palette } from '../theme/palette';

export type IoniconName = ComponentProps<typeof Ionicons>['name'];

// Maps the curated icon-token vocabulary CategoryPalette.ICONS defines server-side (backend/src/
// main/java/com/finora/util/CategoryPalette.java) to an Ionicons glyph -- mirrors
// frontend/src/lib/categoryIcons.ts's identical ICON_COMPONENTS map, one level removed: web looks
// up a lucide-react component per token, this looks up an Ionicons name per token. Every name
// below was checked against the installed glyph map (@expo/vector-icons's Ionicons.json), not
// guessed from memory -- an icon name that doesn't exist renders nothing, silently.
//
// Every default category (the V118 migration's backfill) and every user-created one
// (CategoryPalette's own validation) draws its icon token from exactly this set, so nothing here
// should ever miss -- ICON_NAMES.tag is the fallback for the (should-never-happen) case where the
// backend ships a token this map hasn't been updated for yet.
export const ICON_NAMES: Record<string, IoniconName> = {
  tag: 'pricetag-outline',
  home: 'home-outline',
  'shopping-cart': 'cart-outline',
  utensils: 'restaurant-outline',
  car: 'car-outline',
  zap: 'flash-outline',
  'shopping-bag': 'bag-outline',
  'heart-pulse': 'pulse-outline',
  film: 'film-outline',
  'trending-up': 'trending-up-outline',
  percent: 'calculator-outline',
  repeat: 'repeat-outline',
  users: 'people-outline',
  landmark: 'business-outline',
  shield: 'shield-checkmark-outline',
  'graduation-cap': 'school-outline',
  'refresh-cw': 'refresh-outline',
  plane: 'airplane-outline',
  gift: 'gift-outline',
  'paw-print': 'paw-outline',
  sofa: 'bed-outline',
  receipt: 'receipt-outline',
  banknote: 'cash-outline',
  briefcase: 'briefcase-outline',
  'arrow-down-circle': 'arrow-down-circle-outline',
  scissors: 'cut-outline',
  // Ionicons has no exact match for some of these, so the nearest is used.
  coffee: 'cafe-outline',
  cookie: 'fast-food-outline',
  pizza: 'pizza-outline',
  sandwich: 'fast-food-outline',
  soup: 'restaurant-outline',
  'ice-cream-cone': 'ice-cream-outline',
  'cake-slice': 'ice-cream-outline',
  wine: 'wine-outline',
  apple: 'nutrition-outline',
  milk: 'pint-outline',
  'shopping-basket': 'basket-outline',
  droplets: 'water-outline',
  flame: 'flame-outline',
  wifi: 'wifi-outline',
  smartphone: 'phone-portrait-outline',
  tv: 'tv-outline',
  'washing-machine': 'shirt-outline',
  wrench: 'build-outline',
  'spray-can': 'brush-outline',
  key: 'key-outline',
  lightbulb: 'bulb-outline',
  'car-front': 'car-sport-outline',
  bike: 'bicycle-outline',
  bus: 'bus-outline',
  'train-front': 'train-outline',
  fuel: 'speedometer-outline',
  'square-parking': 'trail-sign-outline',
  hotel: 'bed-outline',
  luggage: 'briefcase-outline',
  'tree-palm': 'sunny-outline',
  'map-pin': 'location-outline',
  shirt: 'shirt-outline',
  footprints: 'footsteps-outline',
  watch: 'watch-outline',
  gem: 'diamond-outline',
  glasses: 'glasses-outline',
  laptop: 'laptop-outline',
  headphones: 'headset-outline',
  sparkles: 'sparkles-outline',
  pill: 'medkit-outline',
  stethoscope: 'medical-outline',
  dumbbell: 'barbell-outline',
  baby: 'happy-outline',
  'heart-handshake': 'heart-outline',
  dog: 'paw-outline',
  cat: 'paw-outline',
  'flower-2': 'flower-outline',
  clapperboard: 'videocam-outline',
  'gamepad-2': 'game-controller-outline',
  music: 'musical-notes-outline',
  ticket: 'ticket-outline',
  volleyball: 'football-outline',
  trophy: 'trophy-outline',
  camera: 'camera-outline',
  'party-popper': 'balloon-outline',
  'book-open': 'book-outline',
  pencil: 'pencil-outline',
  coins: 'server-outline',
  'piggy-bank': 'wallet-outline',
  sprout: 'leaf-outline',
  'credit-card': 'card-outline',
  'building-2': 'storefront-outline',
  'hand-heart': 'hand-right-outline',
  'undo-2': 'arrow-undo-outline',
  'arrow-left-right': 'swap-horizontal-outline',
  star: 'star-outline',
  globe: 'globe-outline',
};

export function iconNameFor(token: string): IoniconName {
  return ICON_NAMES[token] ?? ICON_NAMES.tag;
}

// Same hex values as CategoryPalette.COLORS server-side -- mirrors web's identical COLOR_HEX.
// A category's own `color` field (from /categories, or stored on a transaction) is the bare
// token, not a ready-to-use hex string; /categories/options' own `colors[].label` IS already hex
// (see CategoryOptions' doc comment in api/endpoints.ts) but this static copy is what lets a
// category badge render its color without an extra options fetch, same reason web keeps one too.
export const COLOR_HEX: Record<string, string> = {
  gray: '#6b7280', blue: '#2563eb', green: '#16a34a', red: '#dc2626', orange: '#ea580c',
  yellow: '#d97706', purple: '#7c3aed', pink: '#db2777', teal: '#0d9488',
  olive: '#4d7c0f', forest: '#166534', sky: '#0284c7', navy: '#1e40af', indigo: '#4f46e5',
  magenta: '#c026d3', rose: '#be123c', brown: '#92400e', slate: '#334155',
};

export function colorHexFor(token: string): string {
  return COLOR_HEX[token] ?? COLOR_HEX.gray;
}

/** This much of one colour over another. */
function mix(hex: string, over: string, part: number): string {
  const channel = (i: number) => Math.round(parseInt(hex.slice(i, i + 2), 16) * part + parseInt(over.slice(i, i + 2), 16) * (1 - part));
  return `#${[1, 3, 5].map((i) => channel(i).toString(16).padStart(2, '0')).join('')}`;
}

/**
 * A category's colour for an icon, a bar or a ring drawn on a card. Lighter in dark, as on the web: more than
 * half of the set, slate and navy most of all, falls under 3 to 1 on the dark card.
 */
export function categoryInk(token: string, palette: Palette): string {
  const hex = colorHexFor(token);
  return palette === dark ? mix(hex, '#ffffff', 0.6) : hex;
}

/**
 * An icon and the pale tile of its own colour behind it, mixed as on the web (`.category-tile` in index.css).
 * The dark card is dark in both themes. Opaque: over the glass, yellow and green would fall under 3 to 1.
 */
export function categoryTile(token: string, on: Palette | 'hero'): { ink: string; tile: string } {
  const hex = colorHexFor(token);
  if (on === 'hero' || on === dark) return { ink: mix(hex, '#ffffff', 0.52), tile: mix(hex, '#1e1d1b', 0.32) };
  return { ink: mix(hex, '#000000', 0.9), tile: mix(hex, on.card, 0.13) };
}
