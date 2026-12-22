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

function ordinal(n: number): string {
  const teen = n % 100
  if (teen >= 11 && teen <= 13) return `${n}th`
  if (n % 10 === 1) return `${n}st`
  if (n % 10 === 2) return `${n}nd`
  if (n % 10 === 3) return `${n}rd`
  return `${n}th`
}

function paymentNumber(text: string): number | null {
  const hash = text.match(/#\s*(\d+)\s*payment/i) || text.match(/\b(\d+)(?:st|nd|rd|th)\s+payment/i)
  if (hash) return Number(hash[1])
  if (/\bfirst payment\b/i.test(text)) return 1
  if (/\bsecond payment\b/i.test(text)) return 2
  if (/\bthird payment\b/i.test(text)) return 3
  return null
}

/** Short label for a recent-payment row. Empty or N/A falls back to the program. */
export function cleanPaidFor(raw: string | null | undefined, program: Program): string {
  const text = (raw || '').replace(/\s+/g, ' ').trim()
  if (!text || /^n\/?a$/i.test(text)) {
    if (program === 'class1') return 'Truck course · payment'
    if (program === 'class5') return 'Car course · payment'
    return 'Payment'
  }
  if (/^car$/i.test(text)) return 'Car course · payment'
  if (/^truck$/i.test(text)) return 'Truck course · payment'

  const parts: string[] = []
  if (/class\s*5\s*\(\s*car\s*\)/i.test(text)) parts.push('Class 5 (car)')
  else if (/class\s*1\s*\(\s*truck\s*\)/i.test(text)) parts.push('Class 1 (truck)')
  else if (/\b(new\s+)?car\b.*\bcourse\b/i.test(text) || /\bcar complete course\b/i.test(text)) parts.push('Car course')
  else if (/\btruck\b.*\bcourse\b/i.test(text)) parts.push('Truck course')

  const pay = paymentNumber(text)
  if (pay) parts.push(`${ordinal(pay)} payment`)

  if (/learner'?s?\s+certificate\s+pickup/i.test(text)) parts.push("Learner's certificate pickup")
  else if (/initial registration fee/i.test(text)) parts.push('Initial registration fee')
  else if (/\bregistration\b/i.test(text) && !/initial registration fee/i.test(text)) parts.push('Registration')

  if (parts.length >= 2 || (parts.length === 1 && /^(CAR|TRUCK)$/i.test(text))) return parts.join(' · ')
  if (parts.length === 1 && pay == null && !/registration|certificate|course/i.test(text)) return text
  if (parts.length > 0) return parts.join(' · ')
  return text
}

export function titleCaseName(name: string): string {
  const trimmed = name.replace(/\s+/g, ' ').trim()
  if (!trimmed) return 'Customer'
  return trimmed.split(' ').map(word => {
    const letters = word.replace(/[^A-Za-zÀ-ÿ]/g, '')
    if (!letters) return word
    const upper = letters.toUpperCase()
    const lower = letters.toLowerCase()
    const alreadyTitle = letters[0] === upper[0] && letters.slice(1) === lower.slice(1)
    if (alreadyTitle) return word
    if (letters !== upper && letters !== lower) return word
    return word.toLowerCase().replace(/[A-Za-zÀ-ÿ]/, char => char.toUpperCase())
  }).join(' ')
}

export function nameInitials(name: string): string {
  const parts = titleCaseName(name).split(' ').filter(Boolean)
  const first = parts[0]?.[0] || 'C'
  const second = parts[1]?.[0] || ''
  return `${first}${second}`.toUpperCase()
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
  if (bucket === 'card') return 'Card'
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
