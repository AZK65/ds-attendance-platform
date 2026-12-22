export interface ParsedStatementRow {
  postedOn: string
  description: string
  amountCents: number
}

export interface ParsedStatement {
  rows: ParsedStatementRow[]
  warnings: string[]
}

function splitCsvLine(line: string): string[] {
  const cells: string[] = []
  let current = ''
  let quoted = false
  for (let i = 0; i < line.length; i++) {
    const char = line[i]
    if (char === '"') {
      if (quoted && line[i + 1] === '"') {
        current += '"'
        i++
      } else {
        quoted = !quoted
      }
    } else if ((char === ',' || char === ';' || char === '\t') && !quoted) {
      cells.push(current.trim())
      current = ''
    } else {
      current += char
    }
  }
  cells.push(current.trim())
  return cells
}

function headerIndex(headers: string[], names: string[]): number {
  const normalized = headers.map(header => header.toLowerCase().replace(/[^a-z0-9]/g, ''))
  for (const name of names) {
    const index = normalized.indexOf(name)
    if (index >= 0) return index
  }
  return -1
}

function parseAmount(raw: string): number | null {
  const text = raw.replace(/[$\s]/g, '').replace(/,/g, '')
  if (!text || text === '-' || text === '–') return null
  const negative = /^\(.*\)$/.test(text) || text.startsWith('-') || text.endsWith('-')
  const numeric = Number(text.replace(/[()]/g, '').replace(/-$/, '').replace(/^-/, ''))
  if (!Number.isFinite(numeric)) return null
  const cents = Math.round(numeric * 100)
  return negative ? -Math.abs(cents) : cents
}

function parseDate(raw: string): string | null {
  const text = raw.trim()
  const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`
  const slash = text.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/)
  if (slash) {
    const first = Number(slash[1])
    const second = Number(slash[2])
    let year = Number(slash[3])
    if (year < 100) year += 2000
    // Canadian statements are usually DD/MM/YYYY. If the first number is > 12, it is the day.
    const dayFirst = first > 12 || second <= 12
    const day = dayFirst && first <= 31 ? first : second
    const month = dayFirst && first <= 31 ? second : first
    if (month < 1 || month > 12 || day < 1 || day > 31) return null
    return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
  }
  const named = text.match(/^(\d{1,2})\s+([A-Za-z]{3,})\s+(\d{4})$/)
  if (named) {
    const months: Record<string, string> = {
      jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06',
      jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12',
      janv: '01', fev: '02', févr: '02', mars: '03', avr: '04', mai: '05', juin: '06',
      juil: '07', aout: '08', août: '08', sept: '09', octo: '10', nove: '11', dece: '12', déc: '12',
    }
    const month = months[named[2].slice(0, 4).toLowerCase()] || months[named[2].slice(0, 3).toLowerCase()]
    if (!month) return null
    return `${named[3]}-${month}-${named[1].padStart(2, '0')}`
  }
  return null
}

/** Parse a bank CSV. Debit/credit columns and a signed amount column are both accepted. */
export function parseStatementCsv(text: string): ParsedStatement {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter(line => line.trim().length > 0)
  const warnings: string[] = []
  if (lines.length < 2) return { rows: [], warnings: ['The file has no transaction rows.'] }

  let headerAt = 0
  for (let i = 0; i < Math.min(lines.length, 12); i++) {
    const headers = splitCsvLine(lines[i]).map(cell => cell.toLowerCase())
    if (headers.some(cell => /date/.test(cell)) && headers.some(cell => /desc|detail|memo|narrat|libell/.test(cell))) {
      headerAt = i
      break
    }
  }

  const headers = splitCsvLine(lines[headerAt])
  const dateIdx = headerIndex(headers, ['date', 'transactiondate', 'posteddate', 'postingdate', 'datedetransaction'])
  const descIdx = headerIndex(headers, ['description', 'details', 'detail', 'memo', 'narrative', 'libelle', 'libellé', 'transaction'])
  const amountIdx = headerIndex(headers, ['amount', 'montant', 'transactionamount'])
  const debitIdx = headerIndex(headers, ['debit', 'withdrawal', 'withdrawals', 'debitamount', 'retrait'])
  const creditIdx = headerIndex(headers, ['credit', 'deposit', 'deposits', 'creditamount', 'depot', 'dépôt'])

  if (dateIdx < 0 || descIdx < 0 || (amountIdx < 0 && debitIdx < 0 && creditIdx < 0)) {
    return { rows: [], warnings: ['Could not find date, description, and amount columns.'] }
  }

  const rows: ParsedStatementRow[] = []
  for (let i = headerAt + 1; i < lines.length; i++) {
    const cells = splitCsvLine(lines[i])
    const postedOn = parseDate(cells[dateIdx] || '')
    const description = (cells[descIdx] || '').replace(/\s+/g, ' ').trim()
    if (!postedOn || !description) {
      warnings.push(`Skipped row ${i + 1}.`)
      continue
    }
    let amountCents: number | null = null
    if (amountIdx >= 0) amountCents = parseAmount(cells[amountIdx] || '')
    if (amountCents == null && (debitIdx >= 0 || creditIdx >= 0)) {
      const debit = debitIdx >= 0 ? parseAmount(cells[debitIdx] || '') : null
      const credit = creditIdx >= 0 ? parseAmount(cells[creditIdx] || '') : null
      if (debit) amountCents = -Math.abs(debit)
      else if (credit) amountCents = Math.abs(credit)
    }
    if (amountCents == null || amountCents === 0) {
      warnings.push(`Skipped row ${i + 1}.`)
      continue
    }
    rows.push({ postedOn, description, amountCents })
  }
  return { rows, warnings }
}

/** Pull date / description / amount lines out of pdftotext output. */
export function parseStatementText(text: string): ParsedStatement {
  const rows: ParsedStatementRow[] = []
  const warnings: string[] = []
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/(\d{4}-\d{2}-\d{2}|\d{1,2}[/-]\d{1,2}[/-]\d{2,4})\s+(.+?)\s+(-?\$?[\d,]+\.\d{2}|\(\$?[\d,]+\.\d{2}\))\s*$/)
    if (!match) continue
    const postedOn = parseDate(match[1])
    const amountCents = parseAmount(match[3])
    const description = match[2].replace(/\s+/g, ' ').trim()
    if (!postedOn || amountCents == null || !description) continue
    rows.push({ postedOn, description, amountCents })
  }
  if (rows.length === 0) warnings.push('No transactions could be read from this PDF. Upload a CSV instead.')
  return { rows, warnings }
}
