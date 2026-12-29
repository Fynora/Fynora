import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown } from 'lucide-react';
import { categoriesApi, type CategoryOption } from '../api/endpoints';
import { CategoryCreateEditPanel } from './CategoryCreateEditPanel';
import { CategoryDeleteDialog } from './CategoryDeleteDialog';
import { CategoryList } from './CategoryList';

interface CategoryComboboxProps {
  value: string;
  onChange: (categoryName: string) => void;
  /**
   * Optional. When provided, "+ Create" hands the typed text back to the parent, which renders
   * the create panel where it wants it (Ledger's edit modal and the two review cards all swap the
   * whole field for the panel). When omitted, the combobox opens the panel itself — that fallback
   * is what makes the reassignment picker inside CategoryDeleteDialog able to create a target,
   * instead of its "+ Create" row doing nothing at all.
   */
  onCreateNew?: (typedText: string) => void;
  /**
   * Optional. Fires alongside onChange whenever a selection resolves to a concrete category --
   * an existing row picked from the list, a fuzzy "did you mean" suggestion, or (notably) a
   * brand-new category just created through this combobox's own inline create panel. onChange
   * only ever carries a name, which is not enough to identify the row unambiguously (a stale or
   * not-yet-refetched ['categories'] cache can't be re-searched by name for a category that was
   * just created in this same interaction). Consumers that need the id -- CategoryDeleteDialog's
   * reassignment-target picker chiefly -- should use this instead of re-deriving it themselves.
   */
  onSelect?: (category: CategoryOption) => void;
  excludeCategoryId?: string;
  /** Optional. Told when this picker's own box (new, change or delete a category) takes its place, and when it goes: a
   *  Save beside it must wait, or it would use the category picked before and drop what is in the box. */
  onBoxOpen?: (open: boolean) => void;
  /**
   * Associates an external `<label htmlFor>` with the real input. Ledger's edit modal has carried
   * `<label htmlFor="edit-txn-category">` since long before this component existed; when the
   * `<select>` that owned that id was replaced, the label stopped pointing at any control at all.
   */
  inputId?: string;
}

type Panel =
  | { kind: 'create'; name: string }
  | { kind: 'edit'; category: CategoryOption }
  | { kind: 'delete'; category: CategoryOption };

export function CategoryCombobox({
  value, onChange, onCreateNew, onSelect, excludeCategoryId, onBoxOpen, inputId,
}: CategoryComboboxProps) {
  // Shared cache key, deliberately: AskOnceCard renders one of these per row (up to ten) and
  // MerchantGroupReviewCard one per merchant group. With a local useState fetch that was N
  // identical uncached GET /categories calls per page, and — worse — N independent snapshots, so
  // a category created in one row's combobox was invisible to the next one, which then offered
  // "+ Create" for a name that already existed and 409ed. One query key fixes both halves.
  const categoriesQ = useQuery({ queryKey: ['categories'], queryFn: () => categoriesApi.list(), retry: false });
  const categories = useMemo(() => categoriesQ.data ?? [], [categoriesQ.data]);

  const [open, setOpen] = useState(false);
  const [panel, setPanel] = useState<Panel | null>(null);
  const boxOpen = panel !== null;
  useEffect(() => { onBoxOpen?.(boxOpen); }, [boxOpen, onBoxOpen]);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  // A plain <input> never lost focus when its dropdown closed -- the field was the thing that
  // stayed focused. The button+popover swap breaks that: the popover (and whatever inside it had
  // focus) unmounts on close, and without this, focus falls back to <body>, stranding keyboard and
  // screen-reader users. Every JS-initiated close below returns focus to the trigger explicitly;
  // a close caused by clicking elsewhere is left alone since the user's focus already moved there.
  const closeAndRefocus = () => {
    setOpen(false);
    triggerRef.current?.focus();
  };

  useEffect(() => {
    const onClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onClickOutside);
    return () => document.removeEventListener('mousedown', onClickOutside);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        closeAndRefocus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open]);

  // Unlike closeAndRefocus, calling triggerRef.current?.focus() at the point `panel` is cleared
  // is too early -- the trigger button doesn't exist in the DOM yet while an edit/create/delete
  // panel is showing (they're a totally different render branch, not an overlay), so the ref is
  // still null in the same tick. Waiting for the effect below to run after the trigger has
  // actually (re)mounted is what makes the focus land.
  const prevPanelRef = useRef<Panel | null>(null);
  useEffect(() => {
    if (prevPanelRef.current && !panel) triggerRef.current?.focus();
    prevPanelRef.current = panel;
  }, [panel]);

  const select = (category: CategoryOption) => {
    onChange(category.name);
    onSelect?.(category);
    closeAndRefocus();
  };

  const create = (typed: string) => {
    setOpen(false);
    if (onCreateNew) onCreateNew(typed);
    else setPanel({ kind: 'create', name: typed });
  };

  const openPanel = (next: Panel) => {
    setOpen(false);
    setPanel(next);
  };

  if (panel?.kind === 'create' || panel?.kind === 'edit') {
    const isEdit = panel.kind === 'edit';
    return (
      <CategoryCreateEditPanel
        mode={isEdit ? 'edit' : 'create'}
        categoryId={isEdit ? panel.category.id : undefined}
        initialName={isEdit ? panel.category.name : panel.name}
        initialIcon={isEdit ? panel.category.icon : undefined}
        initialColor={isEdit ? panel.category.color : undefined}
        initialAiCreationReason={isEdit ? panel.category.aiCreationReason : undefined}
        excludeCategoryId={excludeCategoryId}
        onSaved={(saved) => {
          // A rename has to follow through to the field's own value, or the parent keeps holding
          // a category name that no longer exists. Either branch must still dismiss the panel --
          // select() only closes the popover/query state, never `panel` itself.
          if (!isEdit || panel.category.name === value) select(saved);
          setPanel(null);
        }}
        onCancel={() => setPanel(null)}
      />
    );
  }

  if (panel?.kind === 'delete') {
    return (
      <CategoryDeleteDialog
        category={panel.category}
        onDeleted={() => {
          if (panel.category.name === value) onChange('');
          setPanel(null);
        }}
        onCancel={() => setPanel(null)}
      />
    );
  }

  return (
    <div ref={containerRef} className="relative">
      {/* A button, not a text field: the old plain <input> looked like ordinary typing, giving no
          hint that it opened a list or could create a category. This reads as "click me to pick"
          on sight, and the value on display can never be confused with unsaved typed text. */}
      <button
        ref={triggerRef}
        id={inputId}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        className="w-full flex items-center justify-between gap-2 bg-card border border-border rounded-lg px-3 py-2 text-sm text-left"
        onClick={() => setOpen((o) => !o)}
      >
        <span className={`truncate ${value ? 'text-ink' : 'text-muted'}`}>{value || 'Choose category'}</span>
        <ChevronDown size={14} className="text-muted flex-shrink-0" />
      </button>
      {/* A failed fetch used to be indistinguishable from "you have no categories" — an empty
          dropdown either way — which invites the user to create categories they already have.
          Lives here rather than in each of the three consumers so all of them get it. */}
      {categoriesQ.isError && (
        <p className="text-2xs text-warning mt-1">
          We couldn't load your categories. Please try again.
        </p>
      )}
      {open && (
        <div
          role="listbox"
          aria-label="Categories"
          className="absolute z-10 mt-1 w-full bg-card border border-border rounded-lg shadow-soft max-h-72 overflow-y-auto"
        >
          <CategoryList
            categories={categories} value={value} excludeCategoryId={excludeCategoryId} onSelect={select} onCreate={create}
            onEdit={(category) => openPanel({ kind: 'edit', category })} onDelete={(category) => openPanel({ kind: 'delete', category })}
          />
        </div>
      )}
    </div>
  );
}
