/** Turn Teamup HTML notes into plain lines. */
export function stripDashboardNotes(notes: string | null | undefined): string {
  return (notes || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<p[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
}

function isNoteField(line: string): boolean {
  return /^(phone|transmission|class\s*number|classnumber|classnumberend|email|address|group)\s*:/i.test(line)
}

function isPhoneLine(line: string): boolean {
  const digits = line.replace(/\D/g, '')
  return digits.length >= 10 && !/[A-Za-zÀ-ÿ]/.test(line)
}

/** Student name only. Never returns a phone number or another note field. */
export function studentNameFromEvent(title: string, notes: string | null | undefined): string {
  const lines = stripDashboardNotes(notes).split('\n').map(line => line.trim()).filter(Boolean)
  const labeled = lines
    .map(line => line.match(/^(?:student|name)\s*:\s*(.+)$/i)?.[1]?.trim() || '')
    .find(value => value && !isPhoneLine(value) && !isNoteField(value))
  if (labeled) return labeled
  const first = lines.find(line => !isNoteField(line) && !isPhoneLine(line) && !/^(student|name)\s*:/i.test(line))
  if (first) return first
  const tail = title.split(/\s+-\s+/).slice(1).join(' - ').trim()
  return tail
}
