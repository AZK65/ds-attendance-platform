import { prisma } from '@/lib/db'
import { activeInvoiceWhere } from '@/lib/invoice-deleted'
import { runningPaymentBalances, type RunningInvoice, type RunningBalances } from '@/lib/invoice-running-balance'

/** Require a complete, single account, not a partial identity match. */
export async function verifiedRunningBalances(rows: readonly RunningInvoice[], needsReview: boolean): Promise<RunningBalances | null> {
  if (needsReview || !rows.length || !rows[0].billingAccountId) return null
  const accountId = rows[0].billingAccountId
  if (rows.some(row => row.billingAccountId !== accountId)) return null
  const account = await prisma.billingAccount.findUnique({
    where: { id: accountId }, include: { invoices: { where: activeInvoiceWhere } },
  })
  if (!account || account.invoices.length !== rows.length) return null
  const ownIds = new Set(rows.map(row => row.id))
  if (account.invoices.some(row => !ownIds.has(row.id))) return null
  return runningPaymentBalances({ accountId, openingChargesCents: account.openingChargesCents, invoices: account.invoices })
}
