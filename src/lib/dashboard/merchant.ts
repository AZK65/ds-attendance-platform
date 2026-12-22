import { createHash } from 'node:crypto'

/** Clean a bank description down to a stable merchant key. */
export function cleanMerchant(description: string): string {
  let text = description.toUpperCase()
  text = text.replace(/[#*]/g, ' ')
  text = text.replace(/\b\d{3,}\b/g, ' ')
  text = text.replace(/\b(POS|PURCHASE|ACH|DEBIT|CREDIT|VISA|MC|INTERAC|PAIEMENT|PAYMENT)\b/g, ' ')
  text = text.replace(/[^A-Z0-9&/ -]/g, ' ')
  text = text.replace(/\s+/g, ' ').trim()
  return text.slice(0, 80) || 'UNKNOWN'
}

export function isCloverDeposit(description: string, amountCents: number): boolean {
  return amountCents > 0 && /\bCLOVER\b/i.test(description)
}

export function fileFingerprint(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex')
}

export function rowFingerprint(input: {
  accountName: string
  postedOn: string
  description: string
  amountCents: number
}): string {
  const raw = [
    input.accountName.trim().toLowerCase(),
    input.postedOn,
    input.description.trim().replace(/\s+/g, ' ').toUpperCase(),
    String(input.amountCents),
  ].join('|')
  return createHash('sha256').update(raw).digest('hex')
}
