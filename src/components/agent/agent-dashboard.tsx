'use client'

import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import type { DashboardSpec } from '@/lib/agent/types'

// One categorical ramp, used in order, so two charts in the same answer read
// as one system. Pulled from the app's own chart tokens rather than invented.
const SERIES = [
  'var(--chart-1)',
  'var(--chart-2)',
  'var(--chart-3)',
  'var(--chart-4)',
  'var(--chart-5)',
]

const axis = { stroke: 'var(--muted-foreground)', fontSize: 11 }

function Chart({ chart }: { chart: NonNullable<DashboardSpec['charts']>[number] }) {
  const data = Array.isArray(chart.data) ? chart.data.filter(point => point && typeof point.value === 'number') : []
  if (data.length === 0) return null

  return (
    <figure className="min-w-0 rounded-xl border border-border bg-card p-4">
      <figcaption className="mb-3 text-[13px] font-medium text-card-foreground">{chart.title}</figcaption>
      <div className="h-[200px] w-full">
        <ResponsiveContainer width="100%" height="100%">
          {chart.type === 'line' ? (
            <LineChart data={data} margin={{ top: 4, right: 8, bottom: 0, left: -16 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
              <XAxis dataKey="name" tick={axis} tickLine={false} axisLine={false} />
              <YAxis tick={axis} tickLine={false} axisLine={false} width={48} />
              <Tooltip
                contentStyle={{
                  background: 'var(--popover)',
                  border: '1px solid var(--border)',
                  borderRadius: 8,
                  color: 'var(--popover-foreground)',
                  fontSize: 12,
                }}
              />
              <Line type="monotone" dataKey="value" stroke={SERIES[0]} strokeWidth={2} dot={false} />
            </LineChart>
          ) : chart.type === 'pie' ? (
            <PieChart>
              <Tooltip
                contentStyle={{
                  background: 'var(--popover)',
                  border: '1px solid var(--border)',
                  borderRadius: 8,
                  color: 'var(--popover-foreground)',
                  fontSize: 12,
                }}
              />
              <Pie data={data} dataKey="value" nameKey="name" innerRadius={44} outerRadius={78} paddingAngle={2}>
                {data.map((point, index) => (
                  <Cell key={point.name} fill={SERIES[index % SERIES.length]} />
                ))}
              </Pie>
            </PieChart>
          ) : (
            <BarChart data={data} margin={{ top: 4, right: 8, bottom: 0, left: -16 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
              <XAxis dataKey="name" tick={axis} tickLine={false} axisLine={false} />
              <YAxis tick={axis} tickLine={false} axisLine={false} width={48} />
              <Tooltip
                cursor={{ fill: 'var(--muted)' }}
                contentStyle={{
                  background: 'var(--popover)',
                  border: '1px solid var(--border)',
                  borderRadius: 8,
                  color: 'var(--popover-foreground)',
                  fontSize: 12,
                }}
              />
              <Bar dataKey="value" fill={SERIES[0]} radius={[4, 4, 0, 0]} />
            </BarChart>
          )}
        </ResponsiveContainer>
      </div>
    </figure>
  )
}

export function AgentDashboard({ spec }: { spec: DashboardSpec }) {
  const metrics = (spec.metrics || []).slice(0, 4)
  const charts = (spec.charts || []).slice(0, 2)
  if (metrics.length === 0 && charts.length === 0) return null

  return (
    <section className="my-4 space-y-3">
      {spec.title ? (
        <h3 className="text-[13px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">{spec.title}</h3>
      ) : null}

      {metrics.length > 0 ? (
        <div className={`grid gap-3 ${metrics.length > 2 ? 'sm:grid-cols-2 lg:grid-cols-4' : 'sm:grid-cols-2'}`}>
          {metrics.map(metric => (
            <div key={metric.label} className="rounded-xl border border-border bg-card px-4 py-3">
              <div className="text-[11px] uppercase tracking-[0.12em] text-muted-foreground">{metric.label}</div>
              <div className="mt-1.5 text-[26px] font-semibold leading-none tabular-nums text-card-foreground">
                {metric.value}
              </div>
              {metric.detail ? <div className="mt-1 text-[12px] text-muted-foreground">{metric.detail}</div> : null}
            </div>
          ))}
        </div>
      ) : null}

      {charts.length > 0 ? (
        <div className={`grid gap-3 ${charts.length > 1 ? 'lg:grid-cols-2' : ''}`}>
          {charts.map((chart, index) => (
            <Chart key={`${chart.title}-${index}`} chart={chart} />
          ))}
        </div>
      ) : null}
    </section>
  )
}
