import { phoneDigits, phoneLast10 } from './student-match'

export interface NormalizedPhone {
  /** 11-digit NANP number, country code included. Example: 15145460150 */
  digits: string
  last10: string
  /** +1 (514) 546-0150 */
  display: string
}

export function formatNorthAmericanPhone(digits: string): string {
  const national = digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits
  if (national.length !== 10) return digits ? `+${digits}` : ''
  return `+1 (${national.slice(0, 3)}) ${national.slice(3, 6)}-${national.slice(6)}`
}

/**
 * North American numbers only. Stored values vary:
 * 15145460150, 5145460150, +1 (514) 546-0150, 15145460150@c.us.
 * Returns null when the value is not a usable NANP number.
 */
export function normalizeNorthAmericanPhone(input: string | null | undefined): NormalizedPhone | null {
  if (!input) return null
  const withoutJid = input.trim().replace(/@[A-Za-z0-9.]+$/, '')
  const digits = phoneDigits(withoutJid)
  let canonical = ''
  if (digits.length === 11 && digits.startsWith('1')) canonical = digits
  else if (digits.length === 10) canonical = `1${digits}`
  else return null

  const national = canonical.slice(1)
  const area = national.slice(0, 3)
  const exchange = national.slice(3, 6)
  // NANP area codes and exchanges do not start with 0 or 1.
  if (!/^[2-9]\d{2}$/.test(area) || !/^[2-9]\d{2}$/.test(exchange)) return null

  return {
    digits: canonical,
    last10: phoneLast10(canonical),
    display: formatNorthAmericanPhone(canonical),
  }
}

/** Saved phone with spaces, dashes, parentheses, and plus signs removed. No country code is added. */
export function stripPhoneFormatting(input: string | null | undefined): string {
  return (input ?? '').replace(/[+\s().\-]/g, '')
}

/** WhatsApp user id: digits only, then @c.us. A 10-digit number is not given a leading 1. */
export function phoneToJid(phone: string): string {
  return `${phone.replace(/[^0-9]/g, '')}@c.us`
}

/** JSON stored on ScheduledMessage.memberPhones. Formatting is removed; digits are otherwise unchanged. */
export function scheduledMemberPhonesJson(phones: string[]): string {
  return JSON.stringify(phones.map(phone => stripPhoneFormatting(phone)))
}

export type TruncatedPhoneMatch =
  | { kind: 'replace'; from: string; to: string }
  | { kind: 'same'; from: string; to: string }
  | { kind: 'ambiguous'; from: string; options: string[] }
  | { kind: 'unmatched'; from: string }

/**
 * A pending reminder stored only the last 10 digits. The replacement is a saved
 * student phone whose digits end with those 10. Nothing is invented.
 */
export function matchTruncatedPhone(truncated: string, savedPhones: string[]): TruncatedPhoneMatch {
  const needle = truncated.replace(/\D/g, '')
  if (needle.length !== 10) return { kind: 'unmatched', from: truncated }
  const matches = new Map<string, string>()
  for (const saved of savedPhones) {
    const digits = stripPhoneFormatting(saved)
    if (digits.length >= 10 && digits.endsWith(needle)) matches.set(digits, digits)
  }
  const options = [...matches.keys()]
  if (options.length === 0) return { kind: 'unmatched', from: truncated }
  if (options.length > 1) return { kind: 'ambiguous', from: truncated, options }
  const to = options[0]
  if (to === needle) return { kind: 'same', from: truncated, to }
  return { kind: 'replace', from: truncated, to }
}

export function phoneJid(digits: string): string {
  return `${digits}@c.us`
}

/** Contact ids the app may already have stored for one number. */
export function phoneContactIds(digits: string): string[] {
  const normalized = normalizeNorthAmericanPhone(digits)
  const canonical = normalized?.digits ?? digits.replace(/\D/g, '')
  const last10 = canonical.length >= 10 ? canonical.slice(-10) : canonical
  const withCountry = canonical.length === 11 && canonical.startsWith('1') ? canonical : `1${last10}`
  return [...new Set([
    `${withCountry}@c.us`,
    `${last10}@c.us`,
    `${withCountry}@s.whatsapp.net`,
    `${last10}@s.whatsapp.net`,
  ])]
}

export function samePhone(a: string | null | undefined, b: string | null | undefined): boolean {
  const left = normalizeNorthAmericanPhone(a)
  const right = normalizeNorthAmericanPhone(b)
  if (left && right) return left.last10 === right.last10
  const leftDigits = phoneLast10(a)
  const rightDigits = phoneLast10(b)
  return leftDigits.length === 10 && leftDigits === rightDigits
}
