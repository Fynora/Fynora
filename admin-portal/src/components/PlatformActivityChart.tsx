import { CartesianGrid, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { ActivityTrendPointDto, ReleaseMarker } from '../types';
import { withSep } from '../lib/withSep';

function formatDay(date: string) {
  return withSep(new Date(`${date}T00:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }));
}

/**
 * Platform Activity (dashboard redesign PR4) -- 7 or 30 real daily points from
 * GET /admin/dashboard/activity-trend, not a fabricated sparkline. Release markers (the Activation
 * page's, admin home redesign PR 3) draw as labelled dashed lines on their day. Signups/imports/transactions
 * share one chart rather than three separate ones, since the real question an admin has is
 * whether these moved together -- a signup spike with flat transactions is a different story
 * from both rising at once, and three isolated sparklines wouldn't show that.
 */
export function PlatformActivityChart({ data, markers = [] }: { data: ActivityTrendPointDto[]; markers?: ReleaseMarker[] }) {
  // A marker draws on its day only when that day is a point on the chart.
  const days = new Set(data.map((d) => d.date));
  const shown = markers.filter((m) => days.has(m.date));
  return (
    <ResponsiveContainer width="100%" height={240}>
      {/* left 0 and a 40px axis: a negative left margin pushed the end-anchored y labels past the
          SVG edge, so "30", "60", "120" were clipped and every label read "0". */}
      <LineChart data={data} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
        <CartesianGrid stroke="var(--color-border)" vertical={false} />
        <XAxis
          dataKey="date"
          tickFormatter={formatDay}
          tick={{ fontSize: 11, fill: 'var(--color-muted)' }}
          axisLine={{ stroke: 'var(--color-border)' }}
          tickLine={false}
        />
        <YAxis
          allowDecimals={false}
          tick={{ fontSize: 11, fill: 'var(--color-muted)' }}
          axisLine={false}
          tickLine={false}
          width={40}
        />
        <Tooltip
          labelFormatter={(label) => formatDay(String(label))}
          contentStyle={{
            background: 'var(--color-card)',
            border: '1px solid var(--color-border)',
            borderRadius: 8,
            fontSize: 12,
          }}
        />
        <Legend wrapperStyle={{ fontSize: 12 }} />
        <Line type="monotone" dataKey="transactions" name="Transactions" stroke="rgb(var(--color-primary))" strokeWidth={2} dot={false} />
        <Line type="monotone" dataKey="imports" name="Imports" stroke="var(--color-success)" strokeWidth={2} dot={false} />
        <Line type="monotone" dataKey="signups" name="Signups" stroke="var(--color-muted)" strokeWidth={2} dot={false} />
        {shown.map((m) => (
          <ReferenceLine
            key={m.id}
            x={m.date}
            stroke="var(--color-border)"
            strokeDasharray="4 3"
            label={{ value: m.label, position: 'insideTopLeft', fontSize: 11, fill: 'var(--color-muted)' }}
          />
        ))}
      </LineChart>
    </ResponsiveContainer>
  );
}
