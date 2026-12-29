import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Check, Pencil, Plus, Sparkles, Trash2 } from 'lucide-react';
import { categoriesApi, type CategoryOption } from '../api/endpoints';
import { similarityRatio } from '../lib/similarity';
import { CategoryTile } from './transactions/CategoryTile';

const FUZZY_THRESHOLD = 0.6;
const FUZZY_MAX_SUGGESTIONS = 3;

/**
 * The categories to pick from, with a search that suggests near misses, the person's own ones to change or
 * delete, and "New category". The inside of every category picker: the caller owns the box it is in, and
 * what happens next. It takes focus on opening; arrow keys move through the list and Enter picks.
 */
export function CategoryList({ categories, value, excludeCategoryId, onSelect, onCreate, onEdit, onDelete }: {
  categories: CategoryOption[];
  /** The name of the one chosen now. */
  value: string;
  excludeCategoryId?: string;
  onSelect: (category: CategoryOption) => void;
  /** With what was typed, which may be nothing. */
  onCreate: (typed: string) => void;
  onEdit: (category: CategoryOption) => void;
  onDelete: (category: CategoryOption) => void;
}) {
  const queryClient = useQueryClient();
  const [query, setQuery] = useState('');
  const root = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => { searchRef.current?.focus({ preventScroll: true }); }, []);

  // Warms the icon/color palette the moment the list opens, which is well before the user can
  // actually reach "+ New category" -- by the time they click it, categoriesApi.options() has
  // already resolved, so CategoryCreateEditPanel's own ['category-options'] query serves from
  // cache instead of the panel showing a blank grid for a network round trip.
  useEffect(() => {
    void queryClient.prefetchQuery({ queryKey: ['category-options'], queryFn: categoriesApi.options, staleTime: Infinity });
  }, [queryClient]);

  const pool = useMemo(() => categories.filter((c) => c.id !== excludeCategoryId), [categories, excludeCategoryId]);
  const trimmedQuery = query.trim();
  const matches = useMemo(() => pool.filter((c) => c.name.toLowerCase().includes(trimmedQuery.toLowerCase())), [pool, trimmedQuery]);
  // Against the UNFILTERED list, unlike everything else here, which reads `pool`. `pool` drops
  // excludeCategoryId, and inside CategoryDeleteDialog's reassignment picker that is the very
  // category being deleted -- so typing its exact name found no match, offered "+ Create" for a
  // name that plainly already exists, and 409ed on click. Only this existence check crosses the
  // exclusion; the rows offered for selection still must not include the excluded category.
  const nameTaken = categories.some((c) => c.name.toLowerCase() === trimmedQuery.toLowerCase());

  const suggestions = useMemo(() => {
    if (!trimmedQuery || matches.length > 0) return [];
    return pool
      .map((c) => ({ category: c, score: similarityRatio(c.name, trimmedQuery) }))
      .filter((s) => s.score >= FUZZY_THRESHOLD)
      .sort((a, b) => b.score - a.score)
      .slice(0, FUZZY_MAX_SUGGESTIONS)
      .map((s) => s.category);
  }, [pool, trimmedQuery, matches.length]);

  function onKeyDown(e: KeyboardEvent) {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Enter' && e.target === searchRef.current) {
      // Never the form around the picker, which would save it with the category from before.
      e.preventDefault();
      const exact = matches.find((c) => c.name.toLowerCase() === trimmedQuery.toLowerCase());
      if (trimmedQuery && matches.length) onSelect(exact ?? matches[0]);
      return;
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const stops = [searchRef.current, ...(root.current?.querySelectorAll<HTMLElement>('[role="option"]') ?? [])];
    // On a row's own Change or Delete button, the row it belongs to.
    const from = stops.findIndex((el) => el === e.target || el?.parentElement?.contains(e.target as Node) && el !== searchRef.current);
    stops[Math.min(Math.max(from + (e.key === 'ArrowDown' ? 1 : -1), 0), stops.length - 1)]?.focus();
  }

  return (
    <div ref={root} onKeyDown={onKeyDown}>
      <div className="p-2 border-b border-border sticky top-0 z-[1] bg-card">
        <input
          ref={searchRef}
          aria-label="Search categories"
          placeholder="Search categories"
          className="bg-card text-ink border border-border rounded-lg px-2.5 py-1.5 text-sm w-full max-sm:text-base [@media(pointer:coarse)]:h-11"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>
      {matches.map((c) => {
        const isSelected = c.name === value;
        return (
          <div key={c.id} className={`group flex items-center transition-colors ${isSelected ? 'bg-primary-light' : 'hover:bg-primary-light/50'}`}>
            <button
              type="button"
              role="option"
              aria-selected={isSelected}
              className={`flex-1 min-w-0 flex items-center gap-2.5 text-left px-3 py-1.5 text-sm [@media(pointer:coarse)]:min-h-11 ${isSelected ? 'text-primary font-medium' : 'text-ink'}`}
              onClick={() => onSelect(c)}
            >
              <CategoryTile icon={c.icon} color={c.color} size={28} />
              <span className="min-w-0 flex-1 truncate">{c.name}</span>
              {c.aiCreationReason && (
                <span aria-label={`Created by Fynora: ${c.aiCreationReason}`} title={c.aiCreationReason} className="flex-shrink-0 text-primary">
                  <Sparkles size={12} />
                </span>
              )}
              {isSelected && <Check size={14} className="flex-shrink-0" />}
            </button>
            {/* System categories are immutable by design (see the design spec's system-vs-user
                split), so they get neither control. opacity-0 + group-hover keeps the row clean
                until pointed at; focus-within keeps them reachable by keyboard, and a touch screen,
                which cannot point, always shows them. */}
            {!c.isSystem && (
              <span className="flex items-center gap-1 pr-2 opacity-0 group-hover:opacity-100 focus-within:opacity-100 [@media(pointer:coarse)]:opacity-100">
                <button type="button" aria-label={`Edit ${c.name}`} className="grid place-items-center p-1 rounded text-muted hover:text-ink [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11" onClick={() => onEdit(c)}>
                  <Pencil size={13} />
                </button>
                <button type="button" aria-label={`Delete ${c.name}`} className="grid place-items-center p-1 rounded text-muted hover:text-danger [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11" onClick={() => onDelete(c)}>
                  <Trash2 size={13} />
                </button>
              </span>
            )}
          </div>
        );
      })}
      {suggestions.length > 0 && (
        <div className="px-3 py-1 text-2xs uppercase text-muted">
          Did you mean:
          {suggestions.map((c) => (
            <button key={c.id} type="button" className="ml-2 underline [@media(pointer:coarse)]:min-h-11" onClick={() => onSelect(c)}>
              {c.name}
            </button>
          ))}
        </div>
      )}
      {/* Always offered (unless it'd duplicate an exact match) rather than only once the user has
          typed something new-worthy: creating a category should be discoverable without knowing to
          type first. */}
      {!nameTaken && (
        <button
          type="button"
          className="w-full flex items-center gap-1.5 text-left px-3 py-2 text-sm font-medium text-primary bg-primary-light hover:bg-primary-light/70 border-t border-border sticky bottom-0 [@media(pointer:coarse)]:min-h-11"
          onClick={() => onCreate(trimmedQuery)}
        >
          <Plus size={14} />
          {trimmedQuery ? `Create "${trimmedQuery}"` : 'New category'}
        </button>
      )}
    </div>
  );
}
