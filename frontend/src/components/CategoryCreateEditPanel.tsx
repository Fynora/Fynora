import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { motion } from 'framer-motion';
import { Check, Loader2, RotateCw, Sparkles } from 'lucide-react';
import { categoriesApi, type CategoryOption } from '../api/endpoints';
import { COLOR_ORDER, ICON_GROUPS, categoryColor, iconFor } from '../lib/categoryIcons';
import { suggestCategoryLook } from '../lib/suggestCategoryLook';
import { CategoryTile } from './transactions/CategoryTile';

interface CategoryCreateEditPanelProps {
  mode: 'create' | 'edit';
  initialName?: string;
  categoryId?: string;
  initialIcon?: string;
  initialColor?: string;
  /** Set only in edit mode, for a category Fynora created (spec §10: badge/reason surfaced
   *  wherever a category is managed, not just where it's picked). */
  initialAiCreationReason?: string | null;
  /** A category that must not be offered back when its name is typed: the one being deleted, in the picker for
   *  where its payments should go. */
  excludeCategoryId?: string;
  onSaved: (category: CategoryOption) => void;
  onCancel: () => void;
}

function IconGridSkeleton() {
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(38px,1fr))] gap-1.5" aria-hidden="true">
      {Array.from({ length: 12 }).map((_, i) => (
        <div key={i} className="aspect-square rounded-lg bg-surface animate-pulse" />
      ))}
    </div>
  );
}

function ColorRowSkeleton() {
  return (
    <div className="flex flex-wrap gap-2" aria-hidden="true">
      {Array.from({ length: 8 }).map((_, i) => (
        <div key={i} className="w-6 h-6 rounded-full bg-surface animate-pulse" />
      ))}
    </div>
  );
}

/** 44 px on a touch screen, smaller under a mouse. */
const TOUCH = '[@media(pointer:coarse)]:h-11';

/**
 * Name, colour and icon for a category, with a live preview. A new one gets an icon and colour suggested from its
 * name until the person picks one themselves; a name they already use is said at once, with that category offered.
 */
export function CategoryCreateEditPanel({
  mode, initialName = '', categoryId, initialIcon, initialColor,
  initialAiCreationReason, excludeCategoryId, onSaved, onCancel,
}: CategoryCreateEditPanelProps) {
  const queryClient = useQueryClient();
  // Static reference data (the curated icon/color allow-list) -- staleTime: Infinity means this
  // only ever fetches once per session, cached under the same key CategoryCombobox prefetches on
  // popover-open, so this panel almost never shows the loading state below in practice. Without
  // this, every "+ New category" click re-fetched from a blank { icons: [], colors: [] } default,
  // which is where the ~1s blank-grid delay on every single open came from.
  const optionsQ = useQuery({
    queryKey: ['category-options'],
    queryFn: categoriesApi.options,
    staleTime: Infinity,
  });
  const options = optionsQ.data ?? { icons: [], colors: [] };
  // The same cached list every CategoryCombobox reads.
  const categoriesQ = useQuery({ queryKey: ['categories'], queryFn: () => categoriesApi.list(), retry: false });
  const [name, setName] = useState(initialName);
  const [pickedIcon, setPickedIcon] = useState(initialIcon);
  const [pickedColor, setPickedColor] = useState(initialColor);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  /** Made here already: the screen that opened the box is still working with it, so its own name is not news. */
  const [created, setCreated] = useState<CategoryOption | null>(null);
  const nameHelp = useId();
  // Closed while saving (Cancel, or Skip on the screen around it): a new category is made, but not used for anything.
  // A changed one is still passed on, or the screen would go on using its old name.
  const open = useRef(false);
  useEffect(() => {
    open.current = true;
    return () => { open.current = false; };
  }, []);

  const typed = name.trim();
  const suggested = suggestCategoryLook(mode === 'create' ? name : '');
  // A server from before the larger set refuses the newer ones, so only what it offers is suggested.
  const offers = (list: { token: string }[], token: string) => list.length === 0 || list.some((o) => o.token === token);
  const icon = pickedIcon ?? (offers(options.icons, suggested.icon) ? suggested.icon : 'tag');
  const color = pickedColor ?? (offers(options.colors, suggested.color) ? suggested.color : 'gray');

  const existing = typed === '' ? undefined : (categoriesQ.data ?? []).find(
    (c) => c.id !== categoryId && c.id !== created?.id && c.name.trim().toLowerCase() === typed.toLowerCase(),
  );
  const canUseExisting = existing != null && mode === 'create' && existing.id !== excludeCategoryId;
  const canSave = typed !== '' && !existing && !saving;

  // Only what the server offers, so a pick can never be refused. An icon the category already has stays on show
  // even when a newer one took its place in the groups.
  const labels = new Map(options.icons.map((i) => [i.token, i.label]));
  const groups = ICON_GROUPS.map((g) => ({ ...g, icons: g.icons.filter((i) => labels.has(i)) })).filter((g) => g.icons.length > 0);
  if (initialIcon && labels.has(initialIcon) && !ICON_GROUPS.some((g) => g.icons.includes(initialIcon))) {
    groups.unshift({ name: 'In use now', icons: [initialIcon] });
  }

  const colors = [...options.colors].sort((x, y) => COLOR_ORDER.indexOf(x.token) - COLOR_ORDER.indexOf(y.token));

  // Brings a suggested icon into sight by scrolling the icons alone, never the page.
  const iconsRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = iconsRef.current;
    const chosen = box?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!box || !chosen || pickedIcon != null && pickedIcon !== initialIcon) return;
    // Nothing to suggest: the plain tag is in the last group, so following it would open the list at its end.
    if (pickedIcon == null && icon === 'tag') { box.scrollTop = 0; return; }
    const [outer, inner] = [box.getBoundingClientRect(), chosen.getBoundingClientRect()];
    if (inner.top < outer.top || inner.bottom > outer.bottom) box.scrollTop += inner.top - outer.top - 32;
  }, [icon, pickedIcon, initialIcon, optionsQ.data]);

  const save = async () => {
    if (!canSave) return;
    if (created && created.name === typed && created.icon === icon && created.color === color) {
      onSaved(created);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      // Saved again after a change, when the screen could not use it the first time: the same category, changed.
      const id = categoryId ?? created?.id;
      const saved = id == null
        ? await categoriesApi.create(typed, icon, color)
        : await categoriesApi.update(id, { name: typed, icon, color });
      // Every CategoryCombobox on the page reads the same ['categories'] query. Without this, a
      // category created in one of them stays invisible to its siblings, which then offer
      // "+ Create" for a name that now exists and 409 on the second create.
      if (mode === 'create') setCreated(saved);
      void queryClient.invalidateQueries({ queryKey: ['categories'] });
      // A rename changes the category's display name everywhere it is shown, transaction rows
      // included -- same reason CategoryDeleteDialog invalidates this after a reassignment.
      // Create can't affect existing transactions, so it is left alone.
      if (mode === 'edit') void queryClient.invalidateQueries({ queryKey: ['transactions'] });
      if (open.current || mode === 'edit') onSaved(saved);
    } catch (e: any) {
      setError(e?.response?.data?.message ?? "We couldn't save this category. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  // Some screens hold this box inside a form of their own, which Enter would otherwise send.
  const onNameKey = (e: KeyboardEvent) => {
    if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
    e.preventDefault();
    void save();
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 4, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ duration: 0.15, ease: 'easeOut' }}
      className="p-3.5 border border-border rounded-lg bg-card shadow-card space-y-3.5"
    >
      <div className="flex items-center gap-3">
        <CategoryTile icon={icon} color={color} size={40} />
        <span data-testid="category-preview" className="min-w-0 truncate font-semibold text-ink">{typed || 'New category'}</span>
      </div>

      <div className="space-y-1.5">
        <input
          className="bg-card text-ink border border-border rounded-lg px-3 py-2 text-sm w-full max-sm:text-base [@media(pointer:coarse)]:h-11 focus:outline-none focus:ring-2 focus:ring-primary/40 focus:border-primary transition-shadow"
          value={name}
          maxLength={80}
          onChange={(e) => { setName(e.target.value); setError(null); }}
          onKeyDown={onNameKey}
          placeholder="Category name"
          aria-label="Category name"
          aria-describedby={nameHelp}
          aria-invalid={existing != null}
          autoComplete="off"
          autoFocus
        />
        <div id={nameHelp} aria-live="polite">
          {existing && (
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 text-xs text-ink">
              <span className="min-w-0 break-words">You already have {existing.name}</span>
              {canUseExisting && (
                <button
                  type="button"
                  className={`max-w-full truncate rounded-lg border border-border px-2.5 py-1.5 font-medium hover:bg-surface ${TOUCH}`}
                  onClick={() => onSaved(existing)}
                >
                  Use {existing.name}
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {mode === 'edit' && initialAiCreationReason && (
        <div className="flex items-start gap-2 bg-primary-light text-primary text-2xs rounded-lg px-2.5 py-2">
          <Sparkles size={12} className="flex-shrink-0 mt-0.5" />
          <span>Created by Fynora: {initialAiCreationReason}</span>
        </div>
      )}

      {optionsQ.isError && (
        <div className="flex items-center justify-between gap-2 bg-warning-bg text-warning text-2xs rounded-lg px-2.5 py-2">
          <span>We couldn't load icons and colors.</span>
          <button
            type="button"
            onClick={() => void optionsQ.refetch()}
            className="flex items-center gap-1 font-medium hover:underline flex-shrink-0"
          >
            <RotateCw size={11} /> Retry
          </button>
        </div>
      )}

      <div className="space-y-1.5">
        <p className="text-xs font-medium text-muted">Color</p>
        {optionsQ.isLoading ? (
          <ColorRowSkeleton />
        ) : (
          <div role="group" aria-label="Color" className="grid grid-cols-[repeat(auto-fill,minmax(30px,1fr))] [@media(pointer:coarse)]:grid-cols-[repeat(auto-fill,minmax(44px,1fr))]">
            {colors.map((c) => {
              const isSelected = color === c.token;
              return (
                <button
                  key={c.token}
                  type="button"
                  aria-label={c.token}
                  aria-pressed={isSelected}
                  title={c.token}
                  className={`group grid h-8 place-items-center rounded-lg ${TOUCH}`}
                  onClick={() => setPickedColor(c.token)}
                >
                  <span
                    className={`grid h-6 w-6 place-items-center rounded-full border border-ink/20 transition-transform group-hover:scale-110 ${
                      isSelected ? 'ring-2 ring-offset-2 ring-offset-card ring-ink' : ''
                    }`}
                    style={{ backgroundColor: c.label }}
                  >
                    {isSelected && <Check size={12} className="text-white drop-shadow" aria-hidden="true" />}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      <div className="space-y-1.5">
        <p className="text-xs font-medium text-muted">Icon</p>
        {optionsQ.isLoading ? (
          <IconGridSkeleton />
        ) : groups.length > 0 && (
          <div ref={iconsRef} className="-mx-3.5 max-h-56 space-y-3 overflow-y-auto border-y border-border px-3.5 py-2.5">
            {groups.map((g) => (
              <div key={g.name} role="group" aria-label={g.name}>
                <p className="mb-1 text-2xs text-muted" aria-hidden="true">{g.name}</p>
                <div className="grid grid-cols-[repeat(auto-fill,minmax(38px,1fr))] gap-1 [@media(pointer:coarse)]:grid-cols-[repeat(auto-fill,minmax(44px,1fr))]">
                  {g.icons.map((token) => {
                    const Icon = iconFor(token);
                    const isSelected = icon === token;
                    return (
                      <button
                        key={token}
                        type="button"
                        aria-label={labels.get(token)}
                        aria-pressed={isSelected}
                        title={labels.get(token)}
                        className={`grid h-[38px] place-items-center rounded-lg border ${TOUCH} ${
                          isSelected ? 'category-tile border-current' : 'border-transparent text-muted hover:bg-surface hover:text-ink'
                        }`}
                        style={categoryColor(color)}
                        onClick={() => setPickedIcon(token)}
                      >
                        <Icon size={18} aria-hidden="true" />
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {error && <p role="alert" className="text-xs text-danger">{error}</p>}

      <div className="flex gap-2 justify-end pt-0.5">
        <motion.button
          type="button"
          whileTap={{ scale: 0.96 }}
          className="text-sm px-3 py-1.5 rounded-lg text-muted hover:text-ink hover:bg-surface transition-colors [@media(pointer:coarse)]:h-11"
          onClick={onCancel}
        >
          Cancel
        </motion.button>
        <motion.button
          type="button"
          whileTap={{ scale: 0.96 }}
          className="text-sm px-3 py-1.5 bg-primary text-on-primary rounded-lg flex items-center gap-1.5 disabled:opacity-60 [@media(pointer:coarse)]:h-11"
          disabled={!canSave}
          onClick={() => void save()}
        >
          {saving && <Loader2 size={13} className="animate-spin" />}
          Save
        </motion.button>
      </div>
    </motion.div>
  );
}
