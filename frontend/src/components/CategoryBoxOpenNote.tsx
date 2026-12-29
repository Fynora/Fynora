/** Beside a Save that is off while the box for a category is open: saving then would quietly drop what is in the box. */
export function CategoryBoxOpenNote({ open, className = 'text-xs text-muted' }: { open: boolean; className?: string }) {
  return open ? <p role="status" className={className}>Save or cancel the category first.</p> : null;
}
