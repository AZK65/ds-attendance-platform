/**
 * Wording for a Class 1 student whose theory was completed at another school.
 * Display only. This does not grade competencies or complete a results sheet.
 */

export const THEORY_ELSEWHERE_GRADES = 'Completed at another school – grades not on file'

export const OTHER_SCHOOL_THEORY_ATTESTATION_NOTE =
  "You can upload the other school's theory attestation here. This does not hold back the practical attestation."

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

export interface TheoryCreditSummary {
  previousSchoolName: string
  previousSchoolNumber: string | null
  theoryCompletedOn: string
  note: string | null
  createdBy: string | null
  createdAt: string
  updatedAt: string
  proof: {
    id: string
    originalName: string
    mimeType: string
    sizeBytes: number
    uploadedAt: string
    available: boolean
  } | null
}

export function formatTheoryCreditDate(ymd: string): string {
  const [year, month, day] = ymd.split('-').map(Number)
  if (!year || month < 1 || month > 12 || !day) return ymd
  return `${MONTHS[month - 1]} ${day}, ${year}`
}

/** "Completed at another school (school, date)". */
export function theoryElsewhereProgress(schoolName: string, ymd: string): string {
  return `Completed at another school (${schoolName.trim()}, ${formatTheoryCreditDate(ymd)})`
}

export function theoryProgressLabel(input: {
  credit: { previousSchoolName: string; theoryCompletedOn: string } | null
  hoursLabel: string
}): string {
  if (!input.credit) return input.hoursLabel
  return theoryElsewhereProgress(input.credit.previousSchoolName, input.credit.theoryCompletedOn)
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
