import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { prisma } from '@/lib/db'
import { ensureExpenseCategories, slugifyCategory, CLOVER_SLUG } from '@/lib/dashboard/categories'
import { parseStatementCsv, parseStatementText, type ParsedStatementRow } from '@/lib/dashboard/csv'
import { cleanMerchant, fileFingerprint, isCloverDeposit, rowFingerprint } from '@/lib/dashboard/merchant'
import { monthKey } from '@/lib/dashboard/dates'

const execFileAsync = promisify(execFile)

export interface PreviewRow extends ParsedStatementRow {
  merchantKey: string
  rowFingerprint: string
  duplicate: boolean
  categorySlug: string | null
  categoryName: string | null
  categorySource: 'none' | 'auto'
  needsReview: boolean
}

async function pdfText(bytes: Buffer): Promise<string> {
  const { mkdtemp, writeFile, rm } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const path = await import('node:path')
  const dir = await mkdtemp(path.join(tmpdir(), 'qazi-statement-'))
  const file = path.join(dir, 'statement.pdf')
  try {
    await writeFile(file, bytes)
    const { stdout } = await execFileAsync('pdftotext', ['-layout', file, '-'], { timeout: 15_000, maxBuffer: 4_000_000 })
    return stdout
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

export async function parseUpload(fileName: string, bytes: Buffer): Promise<{ rows: ParsedStatementRow[]; warnings: string[]; mimeType: string }> {
  const lower = fileName.toLowerCase()
  if (lower.endsWith('.pdf')) {
    try {
      const text = await pdfText(bytes)
      const parsed = parseStatementText(text)
      return { ...parsed, mimeType: 'application/pdf' }
    } catch {
      return { rows: [], warnings: ['PDF reading needs pdftotext on the server. Upload a CSV instead.'], mimeType: 'application/pdf' }
    }
  }
  const parsed = parseStatementCsv(bytes.toString('utf8'))
  return { ...parsed, mimeType: 'text/csv' }
}

export async function previewStatement(input: {
  accountName: string
  fileName: string
  bytes: Buffer
}) {
  await ensureExpenseCategories()
  const fingerprint = fileFingerprint(input.bytes)
  const existingFile = await prisma.statementUpload.findFirst({ where: { fileFingerprint: fingerprint } })
  const parsed = await parseUpload(input.fileName, input.bytes)
  const [categories, rules, existingRows] = await Promise.all([
    prisma.expenseCategory.findMany(),
    prisma.merchantCategoryRule.findMany({ include: { category: true } }),
    prisma.bankTransaction.findMany({ select: { rowFingerprint: true } }),
  ])
  const categoryBySlug = new Map(categories.map(category => [category.slug, category]))
  const ruleByMerchant = new Map(rules.map(rule => [rule.merchantKey, rule]))
  const seen = new Set(existingRows.map(row => row.rowFingerprint))

  const rows: PreviewRow[] = parsed.rows.map(row => {
    const merchantKey = cleanMerchant(row.description)
    const fingerprintRow = rowFingerprint({
      accountName: input.accountName,
      postedOn: row.postedOn,
      description: row.description,
      amountCents: row.amountCents,
    })
    const clover = isCloverDeposit(row.description, row.amountCents)
    const rule = ruleByMerchant.get(merchantKey)
    const category = clover ? categoryBySlug.get(CLOVER_SLUG) : rule?.category
    return {
      ...row,
      merchantKey,
      rowFingerprint: fingerprintRow,
      duplicate: seen.has(fingerprintRow),
      categorySlug: category?.slug ?? null,
      categoryName: category?.name ?? null,
      categorySource: category ? 'auto' : 'none',
      needsReview: !category,
    }
  })

  const dates = rows.map(row => row.postedOn).sort()
  return {
    fileFingerprint: fingerprint,
    duplicateFile: Boolean(existingFile),
    accountName: input.accountName,
    fileName: input.fileName,
    mimeType: parsed.mimeType,
    warnings: parsed.warnings,
    periodStart: dates[0] || null,
    periodEnd: dates[dates.length - 1] || null,
    rows,
    newCount: rows.filter(row => !row.duplicate).length,
    duplicateCount: rows.filter(row => row.duplicate).length,
  }
}

export async function saveStatement(input: {
  accountName: string
  fileName: string
  bytes: Buffer
  uploadedBy: string | null
}) {
  const preview = await previewStatement(input)
  if (preview.duplicateFile) {
    return { ok: false as const, error: 'This statement file was already uploaded.', preview }
  }
  if (preview.rows.length === 0) {
    return { ok: false as const, error: preview.warnings[0] || 'No transactions found.', preview }
  }
  const categories = await prisma.expenseCategory.findMany()
  const bySlug = new Map(categories.map(category => [category.slug, category.id]))
  const fresh = preview.rows.filter(row => !row.duplicate)
  const upload = await prisma.statementUpload.create({
    data: {
      accountName: input.accountName,
      fileName: input.fileName,
      fileFingerprint: preview.fileFingerprint,
      mimeType: preview.mimeType,
      periodStart: preview.periodStart,
      periodEnd: preview.periodEnd,
      rowCount: fresh.length,
      uploadedBy: input.uploadedBy,
      transactions: {
        create: fresh.map(row => ({
          accountName: input.accountName,
          postedOn: row.postedOn,
          description: row.description,
          merchantKey: row.merchantKey,
          amountCents: row.amountCents,
          rowFingerprint: row.rowFingerprint,
          categoryId: row.categorySlug ? bySlug.get(row.categorySlug) ?? null : null,
          categorySource: row.categorySource,
          needsReview: row.needsReview,
        })),
      },
    },
  })
  return { ok: true as const, uploadId: upload.id, saved: fresh.length, skipped: preview.duplicateCount }
}

export async function categorizeTransaction(input: {
  id: string
  categoryId: string
  alwaysUse: boolean
}) {
  const category = await prisma.expenseCategory.findUnique({ where: { id: input.categoryId } })
  if (!category) throw new Error('Category not found')
  const row = await prisma.bankTransaction.update({
    where: { id: input.id },
    data: {
      categoryId: category.id,
      categorySource: 'manual',
      needsReview: false,
    },
  })
  if (input.alwaysUse) {
    await prisma.merchantCategoryRule.upsert({
      where: { merchantKey: row.merchantKey },
      update: { categoryId: category.id },
      create: { merchantKey: row.merchantKey, categoryId: category.id },
    })
    await prisma.bankTransaction.updateMany({
      where: { merchantKey: row.merchantKey, categorySource: { not: 'manual' } },
      data: { categoryId: category.id, categorySource: 'auto', needsReview: false },
    })
  } else if (row.merchantKey) {
    const existing = await prisma.merchantCategoryRule.findUnique({ where: { merchantKey: row.merchantKey } })
    if (!existing) {
      await prisma.merchantCategoryRule.create({
        data: { merchantKey: row.merchantKey, categoryId: category.id },
      })
    }
  }
  return row
}

export async function addCategory(name: string) {
  await ensureExpenseCategories()
  const trimmed = name.trim().slice(0, 60)
  if (!trimmed) throw new Error('Category name is required')
  let slug = slugifyCategory(trimmed)
  const taken = await prisma.expenseCategory.findUnique({ where: { slug } })
  if (taken) slug = `${slug}-${Date.now().toString().slice(-4)}`
  const count = await prisma.expenseCategory.count()
  return prisma.expenseCategory.create({
    data: { slug, name: trimmed, kind: 'expense', sortOrder: 80 + count, builtIn: false },
  })
}

export async function expensesPayload(start: string, end: string) {
  await ensureExpenseCategories()
  const [categories, transactions, uploads, cardInvoices] = await Promise.all([
    prisma.expenseCategory.findMany({ orderBy: { sortOrder: 'asc' } }),
    prisma.bankTransaction.findMany({
      where: { postedOn: { gte: start, lte: end } },
      orderBy: [{ postedOn: 'desc' }, { createdAt: 'desc' }],
      include: { category: true },
    }),
    prisma.statementUpload.findMany({ orderBy: { uploadedAt: 'desc' }, take: 12 }),
    prisma.invoice.findMany({
      where: {
        deletedAt: null,
        paymentStatus: 'paid',
        invoiceDate: { gte: start, lte: end },
        OR: [{ paymentMethod: 'card' }, { paymentMethod: 'online' }],
      },
      select: { invoiceDate: true, total: true },
    }),
  ])

  const expenseRows = transactions.filter(row => row.category?.kind === 'expense')
  const expenseCents = expenseRows.reduce((sum, row) => sum - row.amountCents, 0)
  const cloverCents = transactions
    .filter(row => row.category?.slug === CLOVER_SLUG && row.amountCents > 0)
    .reduce((sum, row) => sum + row.amountCents, 0)
  const cardCents = cardInvoices.reduce((sum, row) => sum + Math.round(row.total * 100), 0)

  const byCategory = categories
    .filter(category => category.kind === 'expense')
    .map(category => {
      const cents = expenseRows
        .filter(row => row.categoryId === category.id)
        .reduce((sum, row) => sum - row.amountCents, 0)
      return {
        id: category.id,
        name: category.name,
        amount: Math.round(cents) / 100,
        share: expenseCents === 0 ? 0 : Math.round((cents / expenseCents) * 100),
      }
    })
    .filter(row => row.amount !== 0)
    .sort((a, b) => b.amount - a.amount)

  const months = new Set<string>()
  for (const upload of uploads) {
    if (upload.periodStart) months.add(monthKey(upload.periodStart))
    if (upload.periodEnd) months.add(monthKey(upload.periodEnd))
  }

  return {
    categories,
    totals: {
      expenses: Math.round(expenseCents) / 100,
      needsReview: transactions.filter(row => row.needsReview).length,
      cloverDeposits: Math.round(cloverCents) / 100,
      cardInvoices: Math.round(cardCents) / 100,
      cloverDifference: Math.round(cloverCents - cardCents) / 100,
      statementsUploaded: months.size,
    },
    byCategory,
    transactions: transactions.map(row => ({
      id: row.id,
      postedOn: row.postedOn,
      description: row.description,
      amount: row.amountCents / 100,
      categoryId: row.categoryId,
      categoryName: row.category?.name ?? null,
      categorySlug: row.category?.slug ?? null,
      excluded: row.category?.kind === 'excluded',
      categorySource: row.categorySource,
      needsReview: row.needsReview,
      accountName: row.accountName,
    })),
    uploads: uploads.map(upload => ({
      id: upload.id,
      accountName: upload.accountName,
      fileName: upload.fileName,
      uploadedAt: upload.uploadedAt.toISOString(),
      rowCount: upload.rowCount,
      periodStart: upload.periodStart,
      periodEnd: upload.periodEnd,
    })),
    lastUpload: uploads[0] ? {
      fileName: uploads[0].fileName,
      accountName: uploads[0].accountName,
      rowCount: uploads[0].rowCount,
      uploadedAt: uploads[0].uploadedAt.toISOString(),
    } : null,
  }
}
