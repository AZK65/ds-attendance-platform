'use client'

import { useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Bar, BarChart, CartesianGrid, Cell, ComposedChart, Line, Pie, PieChart,
  ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts'
import {
  Award, Banknote, Barcode, CalendarDays, ChevronDown, ChevronRight, CreditCard, Download,
  ArrowLeftRight, MessageCircle, Receipt, TrendingDown, TrendingUp, Truck, Upload, UserPlus, Users, Wallet,
} from 'lucide-react'
import { DASH_CAR, DASH_CAR_SOFT, DASH_TRUCK, DASH_TRUCK_SOFT, programColor, programSoft } from '@/lib/dashboard/colors'
import './dashboard.css'

type Tab = 'overview' | 'money' | 'students' | 'expenses'
type Program = 'all' | 'class1' | 'class5'
type Preset = 'this-month' | 'last-month' | 'last-3' | 'last-6' | 'last-12' | 'this-year' | 'custom'

const PRESETS: Array<{ id: Preset; label: string }> = [
  { id: 'this-month', label: 'This month' },
  { id: 'last-month', label: 'Last month' },
  { id: 'last-3', label: 'Last 3 months' },
  { id: 'last-6', label: 'Last 6 months' },
  { id: 'last-12', label: 'Last 12 months' },
  { id: 'this-year', label: 'This year' },
  { id: 'custom', label: 'Custom' },
]

const DONUT = ['#262626', '#404040', '#595959', '#737373', '#8c8c8c', '#a6a6a6', '#bfbfbf', '#d6d6d6']

function tipMoney(value: unknown): string {
  return money(typeof value === 'number' ? value : Number(value) || 0)
}

function money(value: number | null | undefined): string {
  if (value == null) return '–'
  const sign = value < 0 ? '−' : ''
  return `${sign}$${Math.abs(value).toLocaleString('en-CA', { maximumFractionDigits: 0 })}`
}

function moneyExact(value: number): string {
  const sign = value < 0 ? '−' : value > 0 ? '+' : ''
  return `${sign}$${Math.abs(value).toLocaleString('en-CA', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

function Delta({ value, points }: { value: number | null; points?: boolean }) {
  if (value == null) return <span className="dash-delta flat">new</span>
  const tone = value > 0 ? 'up' : value < 0 ? 'down' : 'flat'
  const Icon = value < 0 ? TrendingDown : TrendingUp
  const label = points ? `${value > 0 ? '+' : ''}${value} pts` : `${value > 0 ? '+' : ''}${value}%`
  return <span className={`dash-delta ${tone}`}><Icon size={12} />{label}</span>
}

function Kpi({ label, value, icon, foot }: { label: string; value: string; icon: React.ReactNode; foot: React.ReactNode }) {
  return (
    <div className="dash-card dash-kpi">
      <div className="dash-kpi-top"><span>{label}</span><span className="dash-kpi-ic">{icon}</span></div>
      <div className="dash-kpi-v">{value}</div>
      <div className="dash-kpi-f">{foot}</div>
    </div>
  )
}

export default function DashboardPage() {
  const [tab, setTab] = useState<Tab>('overview')
  const [program, setProgram] = useState<Program>('all')
  const [preset, setPreset] = useState<Preset>('this-year')
  const [customStart, setCustomStart] = useState('')
  const [customEnd, setCustomEnd] = useState('')
  const [menuOpen, setMenuOpen] = useState(false)
  const query = `preset=${preset}&program=${program}${preset === 'custom' && customStart && customEnd ? `&start=${customStart}&end=${customEnd}` : ''}`

  const overview = useQuery({
    queryKey: ['dashboard', 'overview', query],
    queryFn: async () => {
      const res = await fetch(`/api/dashboard?tab=overview&${query}`)
      if (!res.ok) throw new Error('Could not load overview')
      return res.json()
    },
    enabled: tab === 'overview',
  })
  const moneyQuery = useQuery({
    queryKey: ['dashboard', 'money', query],
    queryFn: async () => {
      const res = await fetch(`/api/dashboard?tab=money&${query}`)
      if (!res.ok) throw new Error('Could not load money')
      return res.json()
    },
    enabled: tab === 'money',
  })
  const students = useQuery({
    queryKey: ['dashboard', 'students', query],
    queryFn: async () => {
      const res = await fetch(`/api/dashboard?tab=students&${query}`)
      if (!res.ok) throw new Error('Could not load students')
      return res.json()
    },
    enabled: tab === 'students',
  })
  const expenses = useQuery({
    queryKey: ['dashboard', 'expenses', query],
    queryFn: async () => {
      const res = await fetch(`/api/dashboard/expenses?${query}`)
      if (!res.ok) throw new Error('Could not load expenses')
      return res.json()
    },
    enabled: tab === 'expenses',
  })

  const rangeLabel = overview.data?.range?.label || moneyQuery.data?.range?.label || students.data?.range?.label || expenses.data?.range?.label || 'This year'

  return (
    <div className="owner-dash">
      <main className="dash-page">
        <div className="dash-heading">
          <div>
            <h1>Dashboard</h1>
            <p className="dash-sub">Money, students and what needs attention, in one place.</p>
          </div>
          <div className="dash-actions">
            <div style={{ position: 'relative' }}>
              <button className="dash-btn" type="button" onClick={() => setMenuOpen(open => !open)}>
                <CalendarDays size={16} />
                <span>{rangeLabel}</span>
                <ChevronDown size={14} />
              </button>
              {menuOpen && (
                <div className="dash-menu">
                  {PRESETS.map(item => (
                    <button key={item.id} type="button" onClick={() => { setPreset(item.id); if (item.id !== 'custom') setMenuOpen(false) }}>
                      {item.label}
                    </button>
                  ))}
                  {preset === 'custom' && (
                    <div style={{ display: 'grid', gap: 6, padding: 8 }}>
                      <input type="date" value={customStart} onChange={event => setCustomStart(event.target.value)} />
                      <input type="date" value={customEnd} onChange={event => setCustomEnd(event.target.value)} />
                      <button type="button" className="dash-btn sm" onClick={() => setMenuOpen(false)}>Apply</button>
                    </div>
                  )}
                </div>
              )}
            </div>
            <div className="dash-seg">
              {([['all', 'All'], ['class1', 'Class 1'], ['class5', 'Class 5']] as const).map(([id, label]) => (
                <button key={id} type="button" className={program === id ? 'on' : ''} onClick={() => setProgram(id)}>{label}</button>
              ))}
            </div>
          </div>
        </div>

        <div className="dash-tabs">
          {([['overview', 'Overview'], ['money', 'Money'], ['students', 'Students'], ['expenses', 'Expenses']] as const).map(([id, label]) => (
            <button key={id} type="button" className={`dash-tab ${tab === id ? 'on' : ''}`} onClick={() => setTab(id)}>{label}</button>
          ))}
        </div>

        {tab === 'overview' && <OverviewTab data={overview.data} error={overview.error} loading={overview.isLoading} onViewMoney={() => setTab('money')} />}
        {tab === 'money' && <MoneyTab data={moneyQuery.data} error={moneyQuery.error} loading={moneyQuery.isLoading} />}
        {tab === 'students' && <StudentsTab data={students.data} error={students.error} loading={students.isLoading} />}
        {tab === 'expenses' && <ExpensesTab data={expenses.data} error={expenses.error} loading={expenses.isLoading} query={query} />}
      </main>
    </div>
  )
}

type AttentionRow = { key: string; count: number; title: string; detail: string; warning?: boolean; items: Array<{ id: string; name: string; detail: string; href: string | null }> }
type OverviewData = {
  kpis: { revenue: number; revenueChange: number | null; profit: number; profitChange: number | null; expensesRecorded: boolean; activeStudents: number; activeChange: number; newStudents: number; newChange: number; compareLabel: string }
  revenueByMonth: Array<{ month: string; label: string; revenue: number }>
  chartNote: string
  recentPayments: Array<{ id: string; name: string; initials: string; program: string; paidFor: string; method: string | null; amount: number; date: string }>
  today: string
  attention: AttentionRow[]
  week: {
    label: string
    classes: { total: number; truck: number; car: number }
    road: { total: number; truck: number; car: number }
    theory: { total: number; truck: number; car: number }
    days: Array<{ date: string; label: string; truck: number; car: number; total: number; isToday: boolean; isPast: boolean }>
    upNext: { heading: string; leftLabel: string; events: Array<{ id: string; time: string; type: string; name: string; program: string; next: boolean }> }
    newRegistrations: number
    collected: { total: number; count: number }
  }
}
type MoneyMonth = { month: string; card: number; cash: number; etransfer: number; revenue: number; expenses: number; profit: number; margin: number | null }
type MoneyData = { range: { label: string }; note: string; expensesFromStatements: boolean; months: MoneyMonth[]; totals: { revenue: number; expenses: number; profit: number; card: number; cash: number; etransfer: number; margin: number | null; cardShare: number | null } }
type StudentsData = {
  range: { label: string }
  rosterAvailable: boolean
  totals: { all: number; class5: number; class1: number; unknown: number; thisMonth: number; class5ThisMonth: number; class1ThisMonth: number }
  monthly: Array<{ month: string; label: string; class1: number; class5: number; unknown: number }>
  truck: { enrolled: number; avgPractical: number; stages: { registered: number; theory: number; practical: number; road: number; finished: number } }
  car: { enrolled: number; avgSessions: number; stages: { registered: number; theory: number; phase1: number; incar: number; full: number } }
  stuck: Array<{ id: string; name: string; program: string; stage: string; inactiveDays: number; reason: string; href: string | null }>
  stuckTotal: number
}
type ExpenseRow = { id: string; postedOn: string; description: string; amount: number; categoryId: string | null; categorySource: string; needsReview: boolean; excluded: boolean }
type ExpensesData = {
  range: { label: string }
  totals: { expenses: number; needsReview: number; cloverDeposits: number; cardInvoices: number; cloverDifference: number }
  uploads: Array<{ id: string }>
  lastUpload: { fileName: string; rowCount: number; accountName: string } | null
  byCategory: Array<{ id: string; name: string; amount: number; share: number }>
  categories: Array<{ id: string; name: string }>
  transactions: ExpenseRow[]
}
type PreviewData = { fileName: string; newCount: number; duplicateCount: number; duplicateFile: boolean; rows: Array<{ rowFingerprint: string; postedOn: string; description: string; amountCents: number; duplicate: boolean; categoryName: string | null }> }

function OverviewTab({ data, error, loading, onViewMoney }: { data: OverviewData | undefined; error: Error | null; loading: boolean; onViewMoney: () => void }) {
  const [open, setOpen] = useState<string | null>(null)
  if (loading) return <p className="dash-sub">Loading overview…</p>
  if (error || !data) return <p className="dash-error">Overview could not be loaded.</p>
  const selected = data.attention.find(item => item.key === open)
  const icons: Record<string, React.ReactNode> = {
    unpaid: <Receipt size={16} />,
    phase1: <Award size={16} />,
    road: <Truck size={16} />,
    barcodes: <Barcode size={16} />,
    messages: <MessageCircle size={16} />,
  }
  return (
    <>
      <div className="dash-grid dash-kpis">
        <Kpi label="Revenue this month" value={money(data.kpis.revenue)} icon={<Wallet size={15} />} foot={<><Delta value={data.kpis.revenueChange} /><span>vs {data.kpis.compareLabel}</span></>} />
        <Kpi label="Profit this month" value={money(data.kpis.profit)} icon={<TrendingUp size={15} />} foot={<><Delta value={data.kpis.profitChange} /><span>vs {data.kpis.compareLabel}{data.kpis.expensesRecorded ? '' : ' · expenses start after a statement upload'}</span></>} />
        <Kpi label="Active students" value={String(data.kpis.activeStudents)} icon={<Users size={15} />} foot={<><span className={`dash-delta ${data.kpis.activeChange >= 0 ? 'up' : 'down'}`}>{data.kpis.activeChange > 0 ? '+' : ''}{data.kpis.activeChange}</span><span>vs last month</span></>} />
        <Kpi label="New this month" value={String(data.kpis.newStudents)} icon={<UserPlus size={15} />} foot={<><span className={`dash-delta ${data.kpis.newChange >= 0 ? 'up' : 'down'}`}>{data.kpis.newChange > 0 ? '+' : ''}{data.kpis.newChange}</span><span>vs {data.kpis.compareLabel}</span></>} />
      </div>
      <div className="dash-two">
        <div className="dash-stack">
        <div className="dash-card">
          <div className="dash-card-h">
            <div><div className="dash-card-t">Revenue by month</div><div className="dash-card-d">Paid invoices, by invoice date · includes GST/QST</div></div>
            <div className="dash-legend"><span><i className="dash-sw" style={{ background: '#262626' }} />Revenue</span></div>
          </div>
          <div className="dash-card-b">
            <div style={{ height: 318 }}>
              <ResponsiveContainer>
                <BarChart data={data.revenueByMonth}>
                  <CartesianGrid vertical={false} stroke="#f0f0f0" />
                  <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fill: '#737373', fontSize: 12 }} />
                  <YAxis tickLine={false} axisLine={false} tick={{ fill: '#737373', fontSize: 12 }} tickFormatter={value => value === 0 ? '$0' : `$${Math.round(value / 1000)}k`} />
                  <Tooltip formatter={(value) => tipMoney(value)} />
                  <Bar dataKey="revenue" radius={[6, 6, 0, 0]} maxBarSize={44} isAnimationActive={false}>
                    {data.revenueByMonth.map((row, index) => (
                      <Cell key={row.month} fill={index === data.revenueByMonth.length - 1 ? '#262626' : '#3a3a3a'} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
            <div className="dash-card-d" style={{ marginTop: 10 }}>{data.chartNote}</div>
          </div>
        </div>
        <RecentPayments rows={data.recentPayments} today={data.today} onViewMoney={onViewMoney} />
        </div>
        <div className="dash-side">
          <div className="dash-card">
            <div className="dash-card-h">
              <div><div className="dash-card-t">Needs attention</div><div className="dash-card-d">Lists to act on</div></div>
              <span className="dash-tag">5 items</span>
            </div>
            <div className="dash-card-b">
              <ul className="dash-attn">
                {data.attention.map(item => (
                  <li key={item.key}>
                    <button type="button" onClick={() => setOpen(item.key)}>
                      <span className="ic">{icons[item.key]}</span>
                      <span className="n">{item.count}</span>
                      <span><div className="t">{item.title}{item.warning ? ' · low' : ''}</div><div className="s">{item.detail}</div></span>
                      <ChevronRight className="go" size={16} color="#a3a3a3" />
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          </div>
          <ThisWeekCard week={data.week} />
        </div>
      </div>
      {selected && (
        <div className="dash-card" style={{ marginTop: 16 }}>
          <div className="dash-card-h">
            <div><div className="dash-card-t">{selected.title}</div><div className="dash-card-d">{selected.detail}</div></div>
            <button className="dash-btn sm" type="button" onClick={() => setOpen(null)}>Close</button>
          </div>
          <div className="dash-card-b dash-scroll">
            {selected.items.length === 0 ? <p className="dash-sub">Nothing on this list.</p> : (
              <table>
                <thead><tr><th>Name</th><th>Detail</th><th></th></tr></thead>
                <tbody>
                  {selected.items.map(item => (
                    <tr key={item.id}>
                      <td>{item.name}</td>
                      <td style={{ color: '#666' }}>{item.detail}</td>
                      <td className="num">{item.href ? <Link className="dash-btn sm" href={item.href}>View</Link> : null}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}
    </>
  )
}

function dayHeading(date: string, today: string): string {
  const label = `${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(date.slice(5, 7)) - 1]} ${Number(date.slice(8, 10))}`
  if (date === today) return `Today · ${label}`
  const yesterday = new Date(`${today}T12:00:00Z`)
  yesterday.setUTCDate(yesterday.getUTCDate() - 1)
  if (date === yesterday.toISOString().slice(0, 10)) return `Yesterday · ${label}`
  return label
}

function MethodPill({ method }: { method: string | null }) {
  if (!method) return <span className="pay-pill">—</span>
  const Icon = method === 'Cash' ? Banknote : method === 'E-transfer' ? ArrowLeftRight : CreditCard
  const tone = method === 'Cash' ? 'cash' : method === 'E-transfer' ? 'etransfer' : 'card'
  return <span className={`pay-pill ${tone}`}><Icon size={11} />{method}</span>
}

function RecentPayments({ rows, today, onViewMoney }: { rows: OverviewData['recentPayments']; today: string; onViewMoney: () => void }) {
  const groups: Array<{ date: string; rows: OverviewData['recentPayments'] }> = []
  for (const row of rows) {
    const last = groups[groups.length - 1]
    if (last && last.date === row.date) last.rows.push(row)
    else groups.push({ date: row.date, rows: [row] })
  }
  return (
    <div className="dash-card">
      <div className="dash-card-h">
        <div><div className="dash-card-t">Recent payments</div><div className="dash-card-d">Paid invoices · includes GST/QST · newest first</div></div>
        <button className="dash-btn sm" type="button" onClick={onViewMoney}>View all →</button>
      </div>
      <div className="dash-card-b">
        {rows.length === 0 ? <p className="dash-sub">No paid invoices in this range.</p> : groups.map(group => {
          const total = group.rows.reduce((sum, row) => sum + row.amount, 0)
          return (
            <div key={group.date} className="pay-day">
              <div className="pay-day-h">
                <span>{dayHeading(group.date, today)}</span>
                <span>{money(total)} · {group.rows.length} {group.rows.length === 1 ? 'payment' : 'payments'}</span>
              </div>
              {group.rows.map(row => (
                <div key={row.id} className="pay-row">
                  <span className="pay-avatar" style={{ background: programSoft(row.program), color: programColor(row.program) }}>{row.initials}</span>
                  <span className="pay-who">
                    <b>{row.name}</b>
                    <small title={row.paidFor}>{row.paidFor}</small>
                  </span>
                  <span className="pay-amt">
                    <b>{money(row.amount)}</b>
                    <MethodPill method={row.method} />
                  </span>
                </div>
              ))}
            </div>
          )
        })}
      </div>
      <div className="pay-foot">
        <span>Showing the {rows.length} most recent payment{rows.length === 1 ? '' : 's'}</span>
        <button className="dash-btn sm" type="button" onClick={onViewMoney}>Open Money →</button>
      </div>
    </div>
  )
}

function ThisWeekCard({ week }: { week: OverviewData['week'] }) {
  const max = Math.max(1, ...week.days.map(day => day.total))
  return (
    <div className="dash-card dash-week-card">
      <div className="dash-card-h">
        <div><div className="dash-card-t">This week</div><div className="dash-card-d">{week.label}</div></div>
        <Link className="dash-btn sm" href="/scheduling">Open calendar →</Link>
      </div>
      <div className="dash-card-b week-body">
        <div className="week-stats">
          <div>
            <div className="wk-n">{week.classes.total}</div>
            <div className="wk-l">Classes</div>
            <div className="wk-s">
              <span><i className="dash-dot" style={{ background: DASH_TRUCK }} />{week.classes.truck} truck</span>
              <span><i className="dash-dot" style={{ background: DASH_CAR }} />{week.classes.car} car</span>
            </div>
          </div>
          <div>
            <div className="wk-n">{week.road.total}</div>
            <div className="wk-l">Road tests</div>
            <div className="wk-s">
              {week.road.total === 0 ? <span>None booked</span> : (
                <>
                  <span><i className="dash-dot" style={{ background: DASH_TRUCK }} />{week.road.truck} truck</span>
                  <span><i className="dash-dot" style={{ background: DASH_CAR }} />{week.road.car} car</span>
                </>
              )}
            </div>
          </div>
          <div>
            <div className="wk-n">{week.theory.total}</div>
            <div className="wk-l">Theory sessions</div>
            <div className="wk-s">
              <span><i className="dash-dot" style={{ background: DASH_TRUCK }} />{week.theory.truck} Class 1</span>
              <span><i className="dash-dot" style={{ background: DASH_CAR }} />{week.theory.car} Class 5</span>
            </div>
          </div>
        </div>
        <div>
          <div className="week-h"><span>Classes per day</span><span className="dash-legend"><span><i className="dash-dot" style={{ background: DASH_TRUCK }} />Truck</span><span><i className="dash-dot" style={{ background: DASH_CAR }} />Car</span></span></div>
          <div className="day-chart">
            {week.days.map(day => (
              <div key={day.date} className={`day-col${day.isToday ? ' today' : ''}${day.isPast ? ' past' : ''}`}>
                <div className="day-count">{day.total === 0 ? '–' : day.total}</div>
                <div className="day-track">
                  {day.total > 0 && (
                    <div className="day-stack" style={{ height: `${Math.max(12, (day.total / max) * 72)}px` }}>
                      <i style={{ flex: day.car || 0, background: DASH_CAR }} />
                      <i style={{ flex: day.truck || 0, background: DASH_TRUCK }} />
                    </div>
                  )}
                </div>
                <div className="day-name">{day.label}</div>
              </div>
            ))}
          </div>
        </div>
        <div>
          <div className="week-h"><span>{week.upNext.heading}</span><span>{week.upNext.leftLabel}</span></div>
          {week.upNext.events.length === 0 ? <p className="dash-sub">Nothing else scheduled this week.</p> : week.upNext.events.map(event => (
            <div key={event.id} className="up-row">
              <span className="up-time">{event.time}</span>
              <span className="up-main">
                <b>{event.type}</b>
                {event.name ? <small><i className="dash-dot" style={{ background: programColor(event.program) }} />{event.name}</small> : null}
              </span>
              {event.next ? <span className="next-pill">Next</span> : null}
            </div>
          ))}
        </div>
        <div className="week-foot">
          <div><span>New registrations</span><b>{week.newRegistrations}</b></div>
          <div><span>Collected</span><b>{money(week.collected.total)} · {week.collected.count} payment{week.collected.count === 1 ? '' : 's'}</b></div>
        </div>
      </div>
    </div>
  )
}

function MoneyTab({ data, error, loading }: { data: MoneyData | undefined; error: Error | null; loading: boolean }) {
  if (loading) return <p className="dash-sub">Loading money…</p>
  if (error || !data) return <p className="dash-error">Money could not be loaded.</p>
  const chart = data.months.map(row => ({ ...row, label: row.month.slice(5) }))
  const exportCsv = () => {
    const header = 'Month,Card,Cash,E-transfer,Revenue,Expenses,Profit,Margin'
    const lines = data.months.map(row => [row.month, row.card, row.cash, row.etransfer, row.revenue, row.expenses, row.profit, row.margin ?? ''].join(','))
    const blob = new Blob([[header, ...lines].join('\n')], { type: 'text/csv' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = 'dashboard-money.csv'
    link.click()
    URL.revokeObjectURL(url)
  }
  return (
    <>
      <div className="dash-grid dash-kpis">
        <Kpi label={`Revenue, ${data.range.label}`} value={money(data.totals.revenue)} icon={<Wallet size={15} />} foot={<span>Paid invoices · includes GST/QST</span>} />
        <Kpi label={`Expenses, ${data.range.label}`} value={money(data.totals.expenses)} icon={<Receipt size={15} />} foot={<span>{data.expensesFromStatements ? 'From uploaded statements' : 'Upload a statement to record expenses'}</span>} />
        <Kpi label={`Profit, ${data.range.label}`} value={money(data.totals.profit)} icon={<TrendingUp size={15} />} foot={<span>Revenue minus expenses</span>} />
        <Kpi label="Card share of revenue" value={data.totals.cardShare == null ? '–' : `${data.totals.cardShare}%`} icon={<CreditCard size={15} />} foot={<span>Card vs cash and e-transfer</span>} />
      </div>
      <p className="dash-sub" style={{ marginBottom: 12 }}>{data.note}</p>
      <div className="dash-half">
        <div className="dash-card">
          <div className="dash-card-h">
            <div><div className="dash-card-t">Revenue by month</div><div className="dash-card-d">Split by payment method</div></div>
            <div className="dash-legend"><span><i className="dash-sw" style={{ background: '#262626' }} />Card</span><span><i className="dash-sw" style={{ background: '#bdbdbd' }} />Cash</span><span><i className="dash-sw" style={{ background: '#e3e3e3' }} />E-transfer</span></div>
          </div>
          <div className="dash-card-b" style={{ height: 290 }}>
            <ResponsiveContainer>
              <BarChart data={data.months.map(row => ({ ...row, label: monthShort(row.month) }))}>
                <CartesianGrid vertical={false} stroke="#f0f0f0" />
                <XAxis dataKey="label" tickLine={false} axisLine={false} />
                <YAxis tickLine={false} axisLine={false} tickFormatter={value => `$${Math.round(value / 1000)}k`} />
                <Tooltip formatter={(value) => tipMoney(value)} />
                <Bar dataKey="card" stackId="pay" fill="#262626" maxBarSize={36} isAnimationActive={false} />
                <Bar dataKey="cash" stackId="pay" fill="#bdbdbd" maxBarSize={36} isAnimationActive={false} />
                <Bar dataKey="etransfer" stackId="pay" fill="#e3e3e3" radius={[6, 6, 0, 0]} maxBarSize={36} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
        <div className="dash-card">
          <div className="dash-card-h">
            <div><div className="dash-card-t">Revenue, expenses and profit</div><div className="dash-card-d">{data.expensesFromStatements ? 'Expenses from uploaded statements' : 'Expenses stay at zero until a statement is uploaded'}</div></div>
            <div className="dash-legend"><span><i className="dash-sw" style={{ background: '#262626' }} />Revenue</span><span><i className="dash-sw" style={{ background: '#d4d4d4' }} />Expenses</span><span><i className="dash-sw line" style={{ background: '#737373' }} />Profit</span></div>
          </div>
          <div className="dash-card-b" style={{ height: 290 }}>
            <ResponsiveContainer>
              <ComposedChart data={data.months.map(row => ({ ...row, label: monthShort(row.month) }))}>
                <CartesianGrid vertical={false} stroke="#f0f0f0" />
                <XAxis dataKey="label" tickLine={false} axisLine={false} />
                <YAxis tickLine={false} axisLine={false} tickFormatter={value => `$${Math.round(value / 1000)}k`} />
                <Tooltip formatter={(value) => tipMoney(value)} />
                <Bar dataKey="revenue" fill="#262626" maxBarSize={18} radius={[4, 4, 0, 0]} isAnimationActive={false} />
                <Bar dataKey="expenses" fill="#d4d4d4" maxBarSize={18} radius={[4, 4, 0, 0]} isAnimationActive={false} />
                <Line dataKey="profit" stroke="#737373" strokeWidth={2} dot={{ r: 3, fill: '#fff' }} isAnimationActive={false} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>
      <div className="dash-card" style={{ marginTop: 16 }}>
        <div className="dash-card-h">
          <div><div className="dash-card-t">By month</div><div className="dash-card-d">Revenue from invoices · totals include taxes</div></div>
          <button className="dash-btn sm" type="button" onClick={exportCsv}><Download size={14} />Export CSV</button>
        </div>
        <div className="dash-card-b dash-scroll">
          <table>
            <thead><tr><th>Month</th><th className="num">Card</th><th className="num">Cash</th><th className="num">E-transfer</th><th className="num">Revenue</th><th className="num">Expenses</th><th className="num">Profit</th><th className="num">Margin</th></tr></thead>
            <tbody>
              {data.months.map(row => (
                <tr key={row.month}>
                  <td>{monthShort(row.month)} {row.month.slice(0, 4)}</td>
                  <td className="num">{money(row.card)}</td>
                  <td className="num">{row.cash ? money(row.cash) : '–'}</td>
                  <td className="num">{row.etransfer ? money(row.etransfer) : '–'}</td>
                  <td className="num"><b>{money(row.revenue)}</b></td>
                  <td className="num">{money(row.expenses)}</td>
                  <td className="num">{money(row.profit)}</td>
                  <td className="num">{row.margin == null ? '–' : `${row.margin}%`}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td>Total</td>
                <td className="num">{money(data.totals.card)}</td>
                <td className="num">{money(data.totals.cash)}</td>
                <td className="num">{money(data.totals.etransfer)}</td>
                <td className="num">{money(data.totals.revenue)}</td>
                <td className="num">{money(data.totals.expenses)}</td>
                <td className="num">{money(data.totals.profit)}</td>
                <td className="num">{data.totals.margin == null ? '–' : `${data.totals.margin}%`}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
      <span hidden>{chart.length}</span>
    </>
  )
}

function monthShort(month: string): string {
  return ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(month.slice(5, 7)) - 1] || month
}

function Stage({ label, hint, count, total, color }: { label: string; hint?: string; count: number; total: number; color: string }) {
  const pct = total === 0 ? 0 : Math.round((count / total) * 100)
  return (
    <div className="dash-stage">
      <div className="lbl">{label}{hint ? <small>{hint}</small> : null}</div>
      <div className="dash-bar"><i style={{ width: `${pct}%`, background: color }} /></div>
      <div className="val"><b>{count}</b><span>{pct}%</span></div>
    </div>
  )
}

function StudentsTab({ data, error, loading }: { data: StudentsData | undefined; error: Error | null; loading: boolean }) {
  const [stuckShown, setStuckShown] = useState(40)
  if (loading) return <p className="dash-sub">Loading students…</p>
  if (error || !data) return <p className="dash-error">Students could not be loaded.</p>
  return (
    <>
      <div className="dash-grid dash-kpis">
        <Kpi label={`New students, ${data.range.label}`} value={String(data.totals.all)} icon={<UserPlus size={15} />} foot={<span>{data.totals.thisMonth} this month{data.rosterAvailable ? '' : ' · roster offline, using school records'}</span>} />
        <Kpi label="Class 5 (car) new" value={String(data.totals.class5)} icon={<Users size={15} />} foot={<span>{data.totals.class5ThisMonth} this month</span>} />
        <Kpi label="Class 1 (truck) new" value={String(data.totals.class1)} icon={<Truck size={15} />} foot={<span>{data.totals.class1ThisMonth} this month</span>} />
        <Kpi label="Program unknown" value={String(data.totals.unknown)} icon={<Users size={15} />} foot={<span>No class signal yet</span>} />
      </div>
      <div className="dash-card">
        <div className="dash-card-h">
          <div><div className="dash-card-t">New students per month</div><div className="dash-card-d">{data.rosterAvailable ? 'By roster creation date, split by program' : 'By first school record, split by program'}</div></div>
          <div className="dash-legend"><span><i className="dash-dot" style={{ background: DASH_CAR }} />Class 5 · car</span><span><i className="dash-dot" style={{ background: DASH_TRUCK }} />Class 1 · truck</span><span><i className="dash-sw" style={{ background: '#d4d4d4' }} />Unknown</span></div>
        </div>
        <div className="dash-card-b" style={{ height: 270 }}>
          <ResponsiveContainer>
            <BarChart data={data.monthly.map(row => ({ ...row, label: row.label }))}>
              <CartesianGrid vertical={false} stroke="#f0f0f0" />
              <XAxis dataKey="label" tickLine={false} axisLine={false} />
              <YAxis tickLine={false} axisLine={false} allowDecimals={false} />
              <Tooltip />
              <Bar dataKey="class5" stackId="new" fill={DASH_CAR} maxBarSize={44} isAnimationActive={false} />
              <Bar dataKey="class1" stackId="new" fill={DASH_TRUCK} maxBarSize={44} isAnimationActive={false} />
              <Bar dataKey="unknown" stackId="new" fill="#d4d4d4" radius={[6, 6, 0, 0]} maxBarSize={44} isAnimationActive={false} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
      <div className="dash-half" style={{ marginTop: 16 }}>
        <div className="dash-card">
          <div className="dash-card-h"><div><div className="dash-card-t"><span className="dash-dot" style={{ background: DASH_TRUCK, marginRight: 8 }} />Class 1 · truck progress</div><div className="dash-card-d">{data.truck.enrolled} students enrolled in this range, current stage</div></div></div>
          <div className="dash-card-b">
            <Stage label="Registered" count={data.truck.stages.registered} total={data.truck.enrolled} color={DASH_TRUCK} />
            <Stage label="Theory" count={data.truck.stages.theory} total={data.truck.enrolled} color={DASH_TRUCK} />
            <Stage label="Practical" hint="out of 25 classes" count={data.truck.stages.practical} total={data.truck.enrolled} color={DASH_TRUCK} />
            <div className="dash-stage avgrow"><div className="lbl">Avg. classes done</div><div className="dash-bar" style={{ height: 6 }}><i style={{ width: `${Math.min(100, (data.truck.avgPractical / 25) * 100)}%`, background: DASH_TRUCK_SOFT }} /></div><div className="val"><b>{data.truck.avgPractical}</b><span>/ 25</span></div></div>
            <Stage label="Road test" count={data.truck.stages.road} total={data.truck.enrolled} color={DASH_TRUCK} />
            <Stage label="Finished" count={data.truck.stages.finished} total={data.truck.enrolled} color={DASH_TRUCK} />
          </div>
        </div>
        <div className="dash-card">
          <div className="dash-card-h"><div><div className="dash-card-t"><span className="dash-dot" style={{ background: DASH_CAR, marginRight: 8 }} />Class 5 · car progress</div><div className="dash-card-d">{data.car.enrolled} students enrolled in this range, current stage</div></div><span className="dash-tag">Approximate</span></div>
          <div className="dash-card-b">
            <Stage label="Registered" count={data.car.stages.registered} total={data.car.enrolled} color={DASH_CAR} />
            <Stage label="Theory" count={data.car.stages.theory} total={data.car.enrolled} color={DASH_CAR} />
            <Stage label="Phase 1 certificate" count={data.car.stages.phase1} total={data.car.enrolled} color={DASH_CAR} />
            <Stage label="In-car" hint="out of 15 sessions" count={data.car.stages.incar} total={data.car.enrolled} color={DASH_CAR} />
            <div className="dash-stage avgrow"><div className="lbl">Avg. sessions done</div><div className="dash-bar" style={{ height: 6 }}><i style={{ width: `${Math.min(100, (data.car.avgSessions / 15) * 100)}%`, background: DASH_CAR_SOFT }} /></div><div className="val"><b>{data.car.avgSessions}</b><span>/ 15</span></div></div>
            <Stage label="Full certificate" count={data.car.stages.full} total={data.car.enrolled} color={DASH_CAR} />
          </div>
        </div>
      </div>
      <div className="dash-card" style={{ marginTop: 16 }}>
        <div className="dash-card-h"><div><div className="dash-card-t">Stuck / inactive</div><div className="dash-card-d">Created or enrolled in the last 12 months · no class or activity in 14+ days and nothing booked</div></div><span className="dash-tag">{data.stuckTotal} students</span></div>
        <div className="dash-card-b dash-scroll">
          <table>
            <thead><tr><th>Student</th><th>Program</th><th>Stage</th><th>Inactive for</th><th>Why flagged</th><th></th></tr></thead>
            <tbody>
              {data.stuck.length === 0 && <tr><td colSpan={6}>No stuck students right now.</td></tr>}
              {data.stuck.slice(0, stuckShown).map(row => (
                <tr key={row.id}>
                  <td><b style={{ fontWeight: 500 }}>{row.name}</b></td>
                  <td><span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}><i className="dash-dot" style={{ background: programColor(row.program) }} />{row.program === 'class1' ? 'Class 1' : row.program === 'class5' ? 'Class 5' : 'Unknown'}</span></td>
                  <td>{row.stage}</td>
                  <td>{row.inactiveDays} days</td>
                  <td style={{ color: '#666' }}>{row.reason}</td>
                  <td className="num">{row.href ? <Link className="dash-btn sm" href={row.href}>View</Link> : '–'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {data.stuck.length > stuckShown && (
            <button className="dash-btn sm" type="button" style={{ marginTop: 12 }} onClick={() => setStuckShown(count => count + 40)}>
              Show more
            </button>
          )}
        </div>
      </div>
    </>
  )
}

function ExpensesTab({ data, error, loading, query }: { data: ExpensesData | undefined; error: Error | null; loading: boolean; query: string }) {
  const client = useQueryClient()
  const fileRef = useRef<HTMLInputElement>(null)
  const [account, setAccount] = useState('Operating')
  const [preview, setPreview] = useState<PreviewData | null>(null)
  const [filter, setFilter] = useState<'all' | 'review' | 'auto' | 'excluded'>('all')
  const [alwaysUse, setAlwaysUse] = useState(true)
  const [newCategory, setNewCategory] = useState('')
  const [message, setMessage] = useState('')
  const fileBytes = useRef<File | null>(null)

  const rows = useMemo(() => {
    const list = data?.transactions || []
    if (filter === 'review') return list.filter(row => row.needsReview)
    if (filter === 'auto') return list.filter(row => row.categorySource === 'auto')
    if (filter === 'excluded') return list.filter(row => row.excluded)
    return list
  }, [data, filter])

  if (loading) return <p className="dash-sub">Loading expenses…</p>
  if (error || !data) return <p className="dash-error">Expenses could not be loaded.</p>

  const refresh = () => client.invalidateQueries({ queryKey: ['dashboard'] })

  const onFile = async (file: File) => {
    fileBytes.current = file
    const form = new FormData()
    form.set('file', file)
    form.set('accountName', account)
    const res = await fetch('/api/dashboard/expenses/preview', { method: 'POST', body: form })
    const body = await res.json()
    if (!res.ok) { setMessage(body.error || 'Preview failed'); return }
    setPreview(body)
    setMessage('')
  }

  const save = async () => {
    if (!fileBytes.current) return
    const form = new FormData()
    form.set('file', fileBytes.current)
    form.set('accountName', account)
    const res = await fetch('/api/dashboard/expenses/upload', { method: 'POST', body: form })
    const body = await res.json()
    if (!res.ok) { setMessage(body.error || 'Save failed'); return }
    setPreview(null)
    setMessage(`Saved ${body.saved} transactions.`)
    refresh()
  }

  const categorize = async (id: string, categoryId: string) => {
    await fetch('/api/dashboard/expenses/transactions', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, categoryId, alwaysUse }),
    })
    refresh()
  }

  const addCat = async () => {
    if (!newCategory.trim()) return
    await fetch('/api/dashboard/expenses', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: newCategory }),
    })
    setNewCategory('')
    refresh()
  }

  return (
    <>
      <div className="dash-grid dash-kpis">
        <Kpi label="Expenses this period" value={money(data.totals.expenses)} icon={<Receipt size={15} />} foot={<span>{data.range.label}</span>} />
        <Kpi label="Statements uploaded" value={String(data.uploads.length)} icon={<Upload size={15} />} foot={<span>{data.range.label}</span>} />
        <Kpi label="Needs review" value={String(data.totals.needsReview)} icon={<Receipt size={15} />} foot={<span>transactions to check</span>} />
        <Kpi label="Clover deposits excluded" value={money(data.totals.cloverDeposits)} icon={<CreditCard size={15} />} foot={<span>already counted as card revenue</span>} />
      </div>
      <div className="dash-card dash-upl">
        <div>
          <div className="dash-card-t">Bank statements</div>
          <div className="dash-card-d">
            {data.lastUpload
              ? `Last upload: ${data.lastUpload.fileName} · ${data.lastUpload.rowCount} transactions · ${data.lastUpload.accountName}`
              : 'No statement uploaded yet. CSV first; PDF if the server can read it.'}
          </div>
          {message && <div className="dash-card-d">{message}</div>}
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <input value={account} onChange={event => setAccount(event.target.value)} aria-label="Account" style={{ height: 36, border: '1px solid #e5e5e5', borderRadius: 8, padding: '0 10px' }} />
          <input ref={fileRef} type="file" accept=".csv,.pdf,text/csv,application/pdf" hidden onChange={event => { const file = event.target.files?.[0]; if (file) onFile(file) }} />
          <button className="dash-btn primary" type="button" onClick={() => fileRef.current?.click()}><Upload size={16} />Upload statement</button>
        </div>
      </div>

      {preview && (
        <div className="dash-card" style={{ marginTop: 16 }}>
          <div className="dash-card-h">
            <div><div className="dash-card-t">Preview before saving</div><div className="dash-card-d">{preview.fileName} · {preview.newCount} new · {preview.duplicateCount} already saved{preview.duplicateFile ? ' · this file was uploaded before' : ''}</div></div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button className="dash-btn sm" type="button" onClick={() => setPreview(null)}>Cancel</button>
              <button className="dash-btn sm primary" type="button" disabled={preview.duplicateFile || preview.newCount === 0} onClick={save}>Save statement</button>
            </div>
          </div>
          <div className="dash-card-b dash-scroll">
            <table>
              <thead><tr><th>Date</th><th>Description</th><th className="num">Amount</th><th>Category</th></tr></thead>
              <tbody>
                {preview.rows.slice(0, 40).map(row => (
                  <tr key={row.rowFingerprint}>
                    <td>{row.postedOn}</td>
                    <td>{row.description}{row.duplicate ? ' · duplicate' : ''}</td>
                    <td className="num">{moneyExact(row.amountCents / 100)}</td>
                    <td>{row.categoryName || 'Needs review'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="dash-card" style={{ marginTop: 16, padding: 16 }}>
        <div className="dash-card-t">Clover check</div>
        <div className="dash-card-d">Card invoices {money(data.totals.cardInvoices)} · Clover deposits {money(data.totals.cloverDeposits)} · difference {money(data.totals.cloverDifference)}. Deposits are a payout check only. Revenue stays on invoices.</div>
      </div>

      <div className="dash-exp" style={{ marginTop: 16 }}>
        <div className="dash-card">
          <div className="dash-card-h"><div><div className="dash-card-t">Expenses by category</div><div className="dash-card-d">{data.range.label}</div></div></div>
          <div className="dash-card-b">
            <div style={{ position: 'relative', height: 210 }}>
              <ResponsiveContainer>
                <PieChart>
                  <Pie data={data.byCategory} dataKey="amount" nameKey="name" innerRadius={68} outerRadius={96} paddingAngle={1} isAnimationActive={false}>
                    {data.byCategory.map((row, index) => <Cell key={row.id} fill={DONUT[index % DONUT.length]} />)}
                  </Pie>
                  <Tooltip formatter={(value) => tipMoney(value)} />
                </PieChart>
              </ResponsiveContainer>
              <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', pointerEvents: 'none' }}>
                <div style={{ fontSize: 24, fontWeight: 600 }}>{money(data.totals.expenses)}</div>
                <div className="dash-card-d">Total</div>
              </div>
            </div>
            {data.byCategory.map((row, index) => (
              <div key={row.id} style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) 80px 44px', padding: '7px 0', borderTop: '1px solid #f0f0f0', fontSize: 13.5 }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}><i className="dash-sw" style={{ background: DONUT[index % DONUT.length] }} />{row.name}</span>
                <b style={{ textAlign: 'right', fontWeight: 500 }}>{money(row.amount)}</b>
                <span style={{ textAlign: 'right', color: '#666' }}>{row.share}%</span>
              </div>
            ))}
            <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
              <input value={newCategory} onChange={event => setNewCategory(event.target.value)} placeholder="New category" style={{ flex: 1, height: 32, border: '1px solid #e5e5e5', borderRadius: 8, padding: '0 8px' }} />
              <button className="dash-btn sm" type="button" onClick={addCat}>Add</button>
            </div>
          </div>
        </div>
        <div className="dash-card">
          <div className="dash-card-h">
            <div><div className="dash-card-t">Transactions</div><div className="dash-card-d">{data.range.label}</div></div>
            <div className="dash-filters">
              {([['all', 'All'], ['review', 'Needs review'], ['auto', 'Auto'], ['excluded', 'Excluded']] as const).map(([id, label]) => (
                <button key={id} type="button" className={`pill-filter ${filter === id ? 'on' : ''}`} onClick={() => setFilter(id)}>{label}</button>
              ))}
            </div>
          </div>
          <div className="dash-card-b dash-scroll">
            <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, marginBottom: 8 }}>
              <input type="checkbox" checked={alwaysUse} onChange={event => setAlwaysUse(event.target.checked)} />
              Always use this category for the same merchant
            </label>
            <table>
              <thead><tr><th>Date</th><th>Description</th><th className="num">Amount</th><th>Category</th><th>Status</th></tr></thead>
              <tbody>
                {rows.length === 0 && <tr><td colSpan={5}>No transactions in this range.</td></tr>}
                {rows.map(row => (
                  <tr key={row.id} style={row.excluded ? { color: '#8a8a8a' } : undefined}>
                    <td style={{ whiteSpace: 'nowrap', color: '#666' }}>{row.postedOn}</td>
                    <td>{row.description}</td>
                    <td className="num" style={{ whiteSpace: 'nowrap' }}>{moneyExact(row.amount)}</td>
                    <td>
                      <select value={row.categoryId || ''} onChange={event => categorize(row.id, event.target.value)} style={{ maxWidth: 220, height: 30, borderRadius: 999, border: '1px solid #e5e5e5' }}>
                        <option value="">Uncategorized</option>
                        {data.categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}
                      </select>
                    </td>
                    <td>{row.needsReview ? <span className="dash-tag amber">Needs review</span> : row.categorySource === 'auto' ? <span className="auto">auto</span> : null}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="dash-note">Clover deposits are payouts of card payments already recorded on invoices. They are marked excluded and never added to revenue or expenses.</div>
          </div>
        </div>
      </div>
      <span hidden>{query}</span>
    </>
  )
}
