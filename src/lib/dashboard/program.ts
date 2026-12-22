import { phoneLast10 } from '@/lib/student-match'

export type Program = 'class1' | 'class5' | 'unknown'
export type ProgramFilter = 'all' | 'class1' | 'class5'

export function parseProgramFilter(value: string | null): ProgramFilter {
  if (value === 'class1' || value === 'class5') return value
  return 'all'
}

export function programMatches(program: Program, filter: ProgramFilter): boolean {
  if (filter === 'all') return true
  return program === filter
}

export function programFromInvoiceText(text: string): Program {
  const value = text.toLowerCase()
  const truck = /\b(class\s*1|classe\s*1|truck|camion|rsep)\b/.test(value)
  const car = /\b(class\s*5|classe\s*5|car\b|auto\b|conduite)\b/.test(value) && !truck
  if (truck && !car) return 'class1'
  if (car && !truck) return 'class5'
  if (truck) return 'class1'
  return 'unknown'
}

export function invoiceLineText(lineItems: string): string {
  try {
    const parsed = JSON.parse(lineItems) as Array<{ description?: string }>
    if (!Array.isArray(parsed)) return lineItems
    return parsed.map(item => item.description || '').join(' ')
  } catch {
    return lineItems
  }
}

/** One-line summary of Invoice.lineItems descriptions. Null when none are filled. */
export function invoicePaidFor(lineItems: string, max = 72): string | null {
  let descriptions: string[] = []
  try {
    const parsed = JSON.parse(lineItems) as Array<{ description?: string; name?: string }>
    if (Array.isArray(parsed)) {
      descriptions = parsed
        .map(item => (item.description || item.name || '').replace(/\s+/g, ' ').trim())
        .filter(Boolean)
    }
  } catch {
    const plain = lineItems.replace(/\s+/g, ' ').trim()
    if (plain && plain !== '[]') descriptions = [plain]
  }
  if (descriptions.length === 0) return null
  const text = descriptions.join(' · ')
  if (text.length <= max) return text
  return `${text.slice(0, max - 1).trimEnd()}…`
}

export interface ProgramSignals {
  truckPhones: Set<string>
  carPhones: Set<string>
}

export function classifyPhone(phone: string | null | undefined, signals: ProgramSignals, extraText = ''): Program {
  const key = phoneLast10(phone)
  const truck = key.length >= 10 && signals.truckPhones.has(key)
  const car = key.length >= 10 && signals.carPhones.has(key)
  if (truck && !car) return 'class1'
  if (car && !truck) return 'class5'
  if (truck && car) return 'class1'
  return programFromInvoiceText(extraText)
}

export function paymentBucket(method: string | null | undefined): 'card' | 'cash' | 'etransfer' | 'other' {
  const value = (method || '').trim().toLowerCase()
  if (value === 'cash') return 'cash'
  if (value === 'card' || value === 'online' || value === 'clover') return 'card'
  if (value === 'etransfer' || value === 'e-transfer' || value === 'e_transfer' || value === 'interac' || value === 'transfer') {
    return 'etransfer'
  }
  return 'other'
}

/** Label from the invoice paymentMethod field. Unknown stays blank for the UI to show as —. */
export function paymentMethodLabel(method: string | null | undefined, cloverPaid = false): string | null {
  const value = (method || '').trim()
  if (!value && !cloverPaid) return null
  const bucket = paymentBucket(value || (cloverPaid ? 'card' : ''))
  if (bucket === 'card') return 'Card / Clover'
  if (bucket === 'cash') return 'Cash'
  if (bucket === 'etransfer') return 'E-transfer'
  return value || null
}

const PAID_REGISTRATION = new Set(['captured', 'paid'])

export function registrationPaymentOpen(paymentStatus: string | null | undefined): boolean {
  const value = (paymentStatus || '').trim().toLowerCase()
  if (!value) return true
  return !PAID_REGISTRATION.has(value)
}
