import { prisma } from '@/lib/db'

export const DEFAULT_EXPENSE_CATEGORIES = [
  { slug: 'fuel', name: 'Fuel', kind: 'expense', sortOrder: 10 },
  { slug: 'maintenance', name: 'Truck and car maintenance', kind: 'expense', sortOrder: 20 },
  { slug: 'insurance', name: 'Insurance', kind: 'expense', sortOrder: 30 },
  { slug: 'rent', name: 'Rent', kind: 'expense', sortOrder: 40 },
  { slug: 'ads', name: 'Ads', kind: 'expense', sortOrder: 50 },
  { slug: 'instructor-pay', name: 'Instructor pay', kind: 'expense', sortOrder: 60 },
  { slug: 'saaq-fees', name: 'SAAQ fees', kind: 'expense', sortOrder: 70 },
  { slug: 'other', name: 'Other', kind: 'expense', sortOrder: 80 },
  { slug: 'clover-deposit', name: 'Clover deposit', kind: 'excluded', sortOrder: 90 },
  { slug: 'transfer', name: 'Transfer / not an expense', kind: 'excluded', sortOrder: 100 },
] as const

export const CLOVER_SLUG = 'clover-deposit'
export const TRANSFER_SLUG = 'transfer'

/** Insert the built-in categories when they are missing. Existing rows stay as staff left them. */
export async function ensureExpenseCategories(): Promise<void> {
  for (const category of DEFAULT_EXPENSE_CATEGORIES) {
    await prisma.expenseCategory.upsert({
      where: { slug: category.slug },
      update: {},
      create: {
        slug: category.slug,
        name: category.name,
        kind: category.kind,
        sortOrder: category.sortOrder,
        builtIn: true,
      },
    })
  }
}

export function slugifyCategory(name: string): string {
  const slug = name
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 48)
  return slug || 'category'
}
