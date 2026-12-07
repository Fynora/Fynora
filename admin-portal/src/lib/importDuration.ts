/** ms → a duration a human reads without counting digits. Null is "not measured", never 0. */
export function importDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return 'Not measured';
  return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`;
}
