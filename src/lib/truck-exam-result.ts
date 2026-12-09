export type ExamPart = 'inspection' | 'practical' | 'both'

export interface ExamAttemptInput {
  eventId: string
  examDate: string
  inspectionPassed: boolean
  practicalPassed: boolean
  recordedAt: string
}

export interface ExamOutcome {
  latest: ExamAttemptInput | null
  passed: boolean
  missingParts: Array<'inspection' | 'practical'>
  /** Part to preselect when booking the next exam. */
  nextPart: ExamPart
  badge: string | null
}

export function missingExamParts(attempt: { inspectionPassed: boolean; practicalPassed: boolean }): Array<'inspection' | 'practical'> {
  const missing: Array<'inspection' | 'practical'> = []
  if (!attempt.inspectionPassed) missing.push('inspection')
  if (!attempt.practicalPassed) missing.push('practical')
  return missing
}

export function nextExamPart(missing: Array<'inspection' | 'practical'>): ExamPart {
  if (missing.length === 1) return missing[0]
  return 'both'
}

export function examBadgeLabel(missing: Array<'inspection' | 'practical'>, passed: boolean): string | null {
  if (passed) return 'Passed'
  if (missing.length === 2) return 'Retake: Inspection and Practical'
  if (missing[0] === 'practical') return 'Retake: Practical'
  if (missing[0] === 'inspection') return 'Retake: Inspection'
  return null
}

export function retakePartPhrase(missing: Array<'inspection' | 'practical'>): string {
  if (missing.length === 2) return 'Inspection and Practical'
  if (missing[0] === 'inspection') return 'Inspection'
  return 'Practical'
}

/** Weekday and date in Toronto, such as "Mon Dec 14". */
export function formatExamDay(iso: string): string {
  return new Date(iso).toLocaleDateString('en-US', {
    timeZone: 'America/Toronto',
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  }).replace(',', '')
}

export function retakeBookedBadge(missing: Array<'inspection' | 'practical'>, examStart: string): string {
  return `Retake booked: ${retakePartPhrase(missing)} · ${formatExamDay(examStart)}`
}

export function summarizeExamAttempts(attempts: ExamAttemptInput[]): ExamOutcome {
  const latest = attempts
    .slice()
    .sort((a, b) => b.examDate.localeCompare(a.examDate) || b.recordedAt.localeCompare(a.recordedAt))[0] || null
  if (!latest) {
    return { latest: null, passed: false, missingParts: [], nextPart: 'both', badge: null }
  }
  const missingParts = missingExamParts(latest)
  const passed = missingParts.length === 0
  return {
    latest,
    passed,
    missingParts,
    nextPart: passed ? 'both' : nextExamPart(missingParts),
    badge: examBadgeLabel(missingParts, passed),
  }
}

export function examPartFromNotes(notes: string | null | undefined): ExamPart | null {
  const match = (notes || '').match(/ExamPart:\s*(inspection|practical|both)/i)
  if (!match) return null
  return match[1].toLowerCase() as ExamPart
}
