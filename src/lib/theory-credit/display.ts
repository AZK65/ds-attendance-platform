/**
 * Wording and hour totals for a Class 1 student whose theory was completed
 * at another school. Display only. This does not write attendance or grades.
 */

export const THEORY_ELSEWHERE_LABEL = 'Completed at another school'

export const THEORY_ELSEWHERE_GRADES = 'Completed at another school – grades not on file'

export const THEORY_CREDIT_HOURS_LABEL = '75 / 75 h'

export const OTHER_SCHOOL_THEORY_ATTESTATION_NOTE =
  "You can upload the other school's theory attestation here. This does not hold back the practical attestation."

export const THEORY_CREDIT_PROOF = 'Proof: learner licence presented at sign-up.'

export const CLASS1_THEORY_HOURS = 75
export const CLASS1_PROGRAM_HOURS = 125

export interface TheoryCreditSummary {
  previousSchoolName: string
  theoryCompletedOn: string | null
  createdBy: string | null
  createdAt: string
  updatedAt: string
}

export function theoryElsewhereProgress(schoolName: string): string {
  const school = schoolName.trim()
  return school ? `${THEORY_ELSEWHERE_LABEL} (${school})` : THEORY_ELSEWHERE_LABEL
}

/** Local theory hours, or the full 75 when theory was completed elsewhere. */
export function recordedTheoryHours(credited: boolean, localHours: number): number {
  if (credited) return CLASS1_THEORY_HOURS
  if (!Number.isFinite(localHours) || localHours < 0) return 0
  return Math.min(CLASS1_THEORY_HOURS, localHours)
}

export function programRecorded(theoryHours: number, practicalProgramHours: number): { hours: number; percent: number } {
  const theory = recordedTheoryHours(false, theoryHours)
  const practical = Number.isFinite(practicalProgramHours) && practicalProgramHours > 0 ? practicalProgramHours : 0
  const hours = Math.min(CLASS1_PROGRAM_HOURS, theory + practical)
  const percent = Math.round((hours / CLASS1_PROGRAM_HOURS) * 100)
  return { hours, percent }
}

export function formatProgramHours(hours: number): string {
  const rounded = Math.round(hours * 10) / 10
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1)
}

export function programProgressLines(theoryHours: number, practicalProgramHours: number): { hoursLine: string; percentLine: string; percent: number } {
  const { hours, percent } = programRecorded(theoryHours, practicalProgramHours)
  return {
    hoursLine: `${formatProgramHours(hours)} of ${CLASS1_PROGRAM_HOURS} h`,
    percentLine: `${percent}% of the program recorded`,
    percent,
  }
}

export interface TransferListRow {
  phone: string
  externalStudentId?: number | null
  needsGroup?: boolean
}

export function externalStudentIdOf(
  student: { phone: string; externalStudentId?: number | null },
  dbStudentId: number | null | undefined,
  registrationExternalBySuffix: ReadonlyMap<string, number>,
): number | null {
  if (student.externalStudentId) return student.externalStudentId
  if (dbStudentId) return dbStudentId
  const digits = (student.phone || '').replace(/\D/g, '')
  if (digits.length < 7) return null
  const suffix = digits.length >= 10 ? digits.slice(-10) : digits
  return registrationExternalBySuffix.get(suffix) ?? null
}

export function isTransferStudent(
  externalStudentId: number | null | undefined,
  transferIds: ReadonlySet<number>,
): boolean {
  return externalStudentId != null && transferIds.has(externalStudentId)
}

/**
 * The "Theory completed at another school" card is the saved transfer mark.
 * A Class 1 student with no saved mark does not see it.
 */
export function showsTheoryElsewhereCard(credit: { previousSchoolName: string } | null | undefined): boolean {
  return credit != null
}

/** A saved mark shows the card. No mark shows the button that opens the same form. */
export function theoryTransferProfileControl(
  credit: { previousSchoolName: string } | null | undefined,
): 'card' | 'mark' {
  return showsTheoryElsewhereCard(credit) ? 'card' : 'mark'
}

/** Badge rule for a students-list row, including a synthesized "No group yet" row. */
export function transferMarkForListRow(
  row: TransferListRow,
  dbStudentId: number | null | undefined,
  registrationExternalBySuffix: ReadonlyMap<string, number>,
  transferIds: ReadonlySet<number>,
): boolean {
  return isTransferStudent(
    externalStudentIdOf(row, dbStudentId, registrationExternalBySuffix),
    transferIds,
  )
}
