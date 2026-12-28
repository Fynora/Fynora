import { categoryColor, iconFor } from '../../lib/categoryIcons';

const SIZE = { 28: ['h-7 w-7 rounded-lg', 16], 32: ['h-8 w-8 rounded-[9px]', 18], 40: ['h-10 w-10 rounded-[11px]', 20] } as const;

/** A category's icon in its own colour, on a pale tile of it. Decorative: the name is always written beside it. */
export function CategoryTile({ icon, color, size }: { icon: string; color: string; size: keyof typeof SIZE }) {
  const Icon = iconFor(icon);
  const [box, glyph] = SIZE[size];
  return (
    <span aria-hidden="true" className={`category-tile grid flex-shrink-0 place-items-center ${box}`} style={categoryColor(color)}>
      <Icon size={glyph} />
    </span>
  );
}
