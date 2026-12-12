// The months a picked range covers, for the cards above it. Dates are read as plain YYYY-MM-DD parts:
// `new Date('2026-11-08')` is midnight UTC, which is the day before in any time zone west of it.

const SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function parts(date: string): [number, number, number] {
  const [y, m, d] = date.split('-').map(Number);
  return [y, m, d];
}

/** "Jun–Nov 2026", "Dec 2025–Feb 2026", or "Nov 2026" for a range inside one month. */
export function rangeCardLabel(startDate: string, endDate: string): string {
  const [sy, sm] = parts(startDate);
  const [ey, em] = parts(endDate);
  if (sy === ey && sm === em) return `${SHORT[em - 1]} ${ey}`;
  if (sy === ey) return `${SHORT[sm - 1]}–${SHORT[em - 1]} ${ey}`;
  return `${SHORT[sm - 1]} ${sy}–${SHORT[em - 1]} ${ey}`;
}
