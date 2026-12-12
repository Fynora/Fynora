import type { ComponentPropsWithRef } from 'react';

/** A section with the dashboard's glass look. The look, and its solid fallback, are `.glass-panel` in index.css. */
export function GlassPanel({ className = '', ...rest }: ComponentPropsWithRef<'section'>) {
  return <section {...rest} className={`glass-panel ${className}`.trim()} />;
}
