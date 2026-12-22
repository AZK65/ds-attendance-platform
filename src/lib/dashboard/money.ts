import { prisma } from '@/lib/db'
import { activeInvoiceWhere } from '@/lib/invoice-deleted'
import { ensureExpenseCategories } from '@/lib/dashboard/categories'
import { inRange, monthKey, monthsBetween } from '@/lib/dashboard/dates'
import {
  classifyPhone,
  invoiceLineText,
  paymentBucket,
  programMatches,
  type ProgramFilter,
  type ProgramSignals,
} from '@/lib/dashboard/program'

export interface MonthMoney {
  month: string
  card: number
  cash: number
  etransfer: number
  other: number
  revenue: number
  expenses: number
  profit: number
  margin: number | null
  cloverDeposits: number
  cardInvoices: number
}

function dollars(cents: number): number {
  return Math.round(cents) / 100
}

export async function loadPaidInvoices() {
  return prisma.invoice.findMany({
    where: { ...activeInvoiceWhere, paymentStatus: 'paid' },
    select: {
      id: true,
      invoiceDate: true,
      total: true,
      paymentMethod: true,
      cloverPaid: true,
      studentPhone: true,
      studentName: true,
      lineItems: true,
      createdAt: true,
    },
  })
}

export async function monthlyExpenses(start: string, end: string): Promise<Map<string, { expenses: number; clover: number }>> {
  await ensureExpenseCategories()
  const rows = await prisma.bankTransaction.findMany({
    where: { postedOn: { gte: start, lte: end } },
    select: {
      postedOn: true,
      amountCents: true,
      category: { select: { kind: true, slug: true } },
    },
  })
  const map = new Map<string, { expenses: number; clover: number }>()
  for (const row of rows) {
    const key = monthKey(row.postedOn)
    const current = map.get(key) || { expenses: 0, clover: 0 }
    if (row.category?.slug === 'clover-deposit' && row.amountCents > 0) {
      current.clover += row.amountCents
    } else if (row.category?.kind === 'expense') {
      // Money out increases expenses. A refund (positive) reduces them.
      current.expenses += -row.amountCents
    }
    map.set(key, current)
  }
  return map
}

export async function buildMoneyMonths(input: {
  start: string
  end: string
  program: ProgramFilter
  signals: ProgramSignals
}): Promise<MonthMoney[]> {
  const [invoices, expenses] = await Promise.all([
    loadPaidInvoices(),
    monthlyExpenses(input.start, input.end),
  ])
  const months = monthsBetween(input.start, input.end)
  const buckets = new Map(months.map(month => [month, {
    card: 0, cash: 0, etransfer: 0, other: 0, revenue: 0,
  }]))

  for (const invoice of invoices) {
    if (!inRange(invoice.invoiceDate, input.start, input.end)) continue
    const program = classifyPhone(invoice.studentPhone, input.signals, invoiceLineText(invoice.lineItems))
    if (!programMatches(program, input.program)) continue
    const key = monthKey(invoice.invoiceDate.slice(0, 10))
    const bucket = buckets.get(key)
    if (!bucket) continue
    const amount = Math.round(invoice.total * 100)
    const method = paymentBucket(invoice.paymentMethod)
    bucket[method] += amount
    bucket.revenue += amount
  }

  return months.map(month => {
    const bucket = buckets.get(month) || { card: 0, cash: 0, etransfer: 0, other: 0, revenue: 0 }
    const spent = expenses.get(month) || { expenses: 0, clover: 0 }
    const revenue = dollars(bucket.revenue)
    const expenseTotal = dollars(spent.expenses)
    const profit = Math.round((revenue - expenseTotal) * 100) / 100
    return {
      month,
      card: dollars(bucket.card),
      cash: dollars(bucket.cash),
      etransfer: dollars(bucket.etransfer),
      other: dollars(bucket.other),
      revenue,
      expenses: expenseTotal,
      profit,
      margin: revenue === 0 ? null : Math.round((profit / revenue) * 100),
      cloverDeposits: dollars(spent.clover),
      cardInvoices: dollars(bucket.card),
    }
  })
}

export function sumMoney(rows: MonthMoney[]) {
  const totals = rows.reduce((acc, row) => {
    acc.card += row.card
    acc.cash += row.cash
    acc.etransfer += row.etransfer
    acc.other += row.other
    acc.revenue += row.revenue
    acc.expenses += row.expenses
    acc.profit += row.profit
    acc.cloverDeposits += row.cloverDeposits
    acc.cardInvoices += row.cardInvoices
    return acc
  }, { card: 0, cash: 0, etransfer: 0, other: 0, revenue: 0, expenses: 0, profit: 0, cloverDeposits: 0, cardInvoices: 0 })
  const round = (value: number) => Math.round(value * 100) / 100
  return {
    card: round(totals.card),
    cash: round(totals.cash),
    etransfer: round(totals.etransfer),
    other: round(totals.other),
    revenue: round(totals.revenue),
    expenses: round(totals.expenses),
    profit: round(totals.profit),
    margin: totals.revenue === 0 ? null : Math.round((totals.profit / totals.revenue) * 100),
    cloverDeposits: round(totals.cloverDeposits),
    cardInvoices: round(totals.cardInvoices),
    cardShare: totals.revenue === 0 ? null : Math.round((totals.card / totals.revenue) * 100),
  }
}
