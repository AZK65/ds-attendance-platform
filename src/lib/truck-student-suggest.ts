import { normalizePhone } from '@/lib/phone-normalize'

export interface StudentSuggestion {
  name: string
  phone: string
  vehicleType: 'truck' | 'car'
  externalStudentId: number | null
}

function digits(value: string): string {
  return value.replace(/\D/g, '')
}

function phoneKey(value: string): string {
  const raw = digits(value)
  return raw.length >= 10 ? raw.slice(-10) : raw
}

/** Truck students first, then everyone else, by name. Same phone keeps the truck row. */
export function rankStudentSuggestions(query: string, rows: StudentSuggestion[], limit = 8): StudentSuggestion[] {
  const q = query.trim().toLowerCase()
  const qDigits = digits(q)
  if (q.length < 2) return []
  const byPhone = new Map<string, StudentSuggestion>()
  const nameless: StudentSuggestion[] = []
  for (const row of rows) {
    const name = row.name.trim()
    const phone = normalizePhone(row.phone).digits
    if (!name || phone.replace(/\D/g, '').length < 10) continue
    const haystack = `${name} ${phone}`.toLowerCase()
    if (!haystack.includes(q) && !(qDigits.length >= 3 && phone.includes(qDigits))) continue
    const key = phoneKey(phone)
    const existing = byPhone.get(key)
    const candidate = { ...row, name, phone, vehicleType: row.vehicleType === 'truck' ? 'truck' as const : 'car' as const }
    if (!existing) {
      byPhone.set(key, candidate)
      continue
    }
    const prefer = candidate.vehicleType === 'truck' && existing.vehicleType !== 'truck'
      || (candidate.externalStudentId != null && existing.externalStudentId == null && candidate.vehicleType === existing.vehicleType)
    if (prefer) byPhone.set(key, { ...candidate, name: candidate.name || existing.name })
  }
  void nameless
  return [...byPhone.values()]
    .sort((a, b) => {
      if (a.vehicleType !== b.vehicleType) return a.vehicleType === 'truck' ? -1 : 1
      return a.name.localeCompare(b.name)
    })
    .slice(0, limit)
}
