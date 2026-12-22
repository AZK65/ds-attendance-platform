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

const PAID_REGISTRATION = new Set(['captured', 'paid'])

export function registrationPaymentOpen(paymentStatus: string | null | undefined): boolean {
  const value = (paymentStatus || '').trim().toLowerCase()
  if (!value) return true
  return !PAID_REGISTRATION.has(value)
}
