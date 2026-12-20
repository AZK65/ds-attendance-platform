import { cents } from '@/lib/invoice-ledger'
import { contractPaymentDate } from '@/lib/class1-contract-payments'

export type RunningInvoice = {
  id: string
  invoiceNumber: string
  invoiceDate: string
  paidAt: Date | string | null
  total: number
  paymentStatus: string | null
  billingAccountId: string | null
  chargeCents: number
}
export type RunningBalances = { startingBalance: number; byInvoiceId: Record<string, number> }

/**
 * Historical balances can be derived only when there is one known total, no
 * refunds or extra charges, and payment order is unambiguous. Otherwise do not
 * invent a history from today's balance or legacy snapshots.
 */
export function runningPaymentBalances(input: {
  openingChargesCents: number
  accountId: string
  invoices: readonly RunningInvoice[]
}): RunningBalances | null {
  const { invoices, accountId, openingChargesCents } = input
  if (!accountId || !Number.isSafeInteger(openingChargesCents) || openingChargesCents < 0 || !invoices.length) return null
  if (invoices.some(i => i.billingAccountId !== accountId || !Number.isSafeInteger(i.chargeCents) || i.chargeCents < 0 || !['paid', 'unpaid'].includes(i.paymentStatus || '') || !Number.isFinite(i.total) || i.total < 0)) return null
  const charges = invoices.filter(i => i.chargeCents > 0)
  if (charges.length + (openingChargesCents > 0 ? 1 : 0) !== 1) return null
  const initial = openingChargesCents + charges.reduce((sum, i) => sum + i.chargeCents, 0)
  const payments = invoices.filter(i => i.paymentStatus === 'paid')
  if (payments.some(i => !/^\d{4}-\d{2}-\d{2}$/.test(contractPaymentDate(i)) || (i.paidAt && !Number.isFinite(new Date(i.paidAt).getTime())))) return null
  if (charges.length && payments.some(p => contractPaymentDate(p) < charges[0].invoiceDate)) return null
  const days = new Map<string, RunningInvoice[]>()
  for (const payment of payments) {
    const day = contractPaymentDate(payment)
    days.set(day, [...(days.get(day) || []), payment])
  }
  // Without distinct timestamps, ordering same-day payments would be a guess.
  for (const group of days.values()) {
    if (group.length < 2) continue
    if (group.some(p => !p.paidAt) || new Set(group.map(p => new Date(p.paidAt!).getTime())).size !== group.length) return null
  }
  payments.sort((a, b) => contractPaymentDate(a).localeCompare(contractPaymentDate(b))
    || new Date(a.paidAt!).getTime() - new Date(b.paidAt!).getTime())
  let remaining = initial
  const result: Record<string, number> = {}
  for (const payment of payments) {
    remaining -= cents(payment.total)
    result[payment.id] = remaining / 100
  }
  return { startingBalance: initial / 100, byInvoiceId: result }
}
