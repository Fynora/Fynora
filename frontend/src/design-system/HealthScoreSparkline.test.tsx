import { render, screen } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import { HealthScoreSparkline, hasDrawableTrend } from './HealthScoreSparkline';

describe('HealthScoreSparkline', () => {
  it('renders one polyline segment per contiguous run of months', () => {
    render(
      <HealthScoreSparkline
        points={[
          { yearMonth: '2026-04', score: 40 },
          { yearMonth: '2026-05', score: 45 },
          // gap at 2026-06 -- nobody opened the dashboard that month
          { yearMonth: '2026-07', score: 55 },
          { yearMonth: '2026-08', score: 51 },
        ]}
      />
    );
    // Two contiguous runs (Apr-May, Jul-Aug) around the June gap -> two polylines, not one
    // continuous line that would visually paper over the missing month.
    const svg = screen.getByTestId('health-score-sparkline');
    expect(svg.querySelectorAll('polyline')).toHaveLength(2);
  });

  it('renders nothing for fewer than 2 points', () => {
    render(<HealthScoreSparkline points={[{ yearMonth: '2026-08', score: 51 }]} />);
    expect(screen.queryByTestId('health-score-sparkline')).not.toBeInTheDocument();
  });

  it('renders nothing when no two months are consecutive', () => {
    render(
      <HealthScoreSparkline
        points={[
          { yearMonth: '2026-10', score: 78 },
          { yearMonth: '2026-12', score: 91 },
        ]}
      />
    );
    expect(screen.queryByTestId('health-score-sparkline')).not.toBeInTheDocument();
  });

  it('draws only the consecutive run when a lone month sits beside it', () => {
    render(
      <HealthScoreSparkline
        points={[
          { yearMonth: '2026-07', score: 60 },
          { yearMonth: '2026-09', score: 66 },
          { yearMonth: '2026-10', score: 70 },
        ]}
      />
    );
    expect(screen.getByTestId('health-score-sparkline').querySelectorAll('polyline')).toHaveLength(1);
  });

  it('treats December-to-January as contiguous across a year boundary', () => {
    render(
      <HealthScoreSparkline
        points={[
          { yearMonth: '2026-11', score: 40 },
          { yearMonth: '2026-12', score: 45 },
          { yearMonth: '2027-01', score: 50 },
        ]}
      />
    );
    // One single contiguous run across the year rollover, not treated as a gap.
    const svg = screen.getByTestId('health-score-sparkline');
    expect(svg.querySelectorAll('polyline')).toHaveLength(1);
  });
});

describe('hasDrawableTrend', () => {
  it('is false for no points and for a single point', () => {
    expect(hasDrawableTrend([])).toBe(false);
    expect(hasDrawableTrend([{ yearMonth: '2026-12', score: 91 }])).toBe(false);
  });

  it('is false when every month stands alone', () => {
    expect(hasDrawableTrend([
      { yearMonth: '2026-08', score: 70 },
      { yearMonth: '2026-10', score: 78 },
      { yearMonth: '2026-12', score: 91 },
    ])).toBe(false);
  });

  it('is true for two consecutive months, across a year boundary too', () => {
    expect(hasDrawableTrend([
      { yearMonth: '2026-11', score: 84 },
      { yearMonth: '2026-12', score: 91 },
    ])).toBe(true);
    expect(hasDrawableTrend([
      { yearMonth: '2026-12', score: 91 },
      { yearMonth: '2027-01', score: 88 },
    ])).toBe(true);
  });

  it('is true when one consecutive pair sits among lone months', () => {
    expect(hasDrawableTrend([
      { yearMonth: '2026-06', score: 55 },
      { yearMonth: '2026-08', score: 70 },
      { yearMonth: '2026-09', score: 72 },
      { yearMonth: '2026-11', score: 84 },
    ])).toBe(true);
  });
});
