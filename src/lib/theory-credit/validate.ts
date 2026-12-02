import { isFutureYmd, isValidYmd } from '@/lib/rsep1/values'
import { TheoryCreditError } from './errors'

export interface TheoryCreditFields {
  previousSchoolName: string
  previousSchoolNumber: string | null
  theoryCompletedOn: string
  note: string | null
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

export function parseTheoryCreditFields(input: {
  previousSchoolName: unknown
  previousSchoolNumber: unknown
  theoryCompletedOn: unknown
  note: unknown
}, now = new Date()): TheoryCreditFields {
  const previousSchoolName = text(input.previousSchoolName)
  if (!previousSchoolName) {
    throw new TheoryCreditError(400, 'school_required', 'Enter the previous school name')
  }
  if (previousSchoolName.length > 160) {
    throw new TheoryCreditError(400, 'school_too_long', 'School name must be 160 characters or fewer')
  }

  const number = text(input.previousSchoolNumber)
  if (number.length > 40) {
    throw new TheoryCreditError(400, 'number_too_long', 'School number must be 40 characters or fewer')
  }

  const theoryCompletedOn = text(input.theoryCompletedOn)
  if (!isValidYmd(theoryCompletedOn)) {
    throw new TheoryCreditError(400, 'invalid_date', 'Theory completed date must be a real day, written YYYY-MM-DD')
  }
  if (isFutureYmd(theoryCompletedOn, now)) {
    throw new TheoryCreditError(400, 'future_date', 'Theory completed date cannot be in the future')
  }

  const note = text(input.note)
  if (note.length > 1000) {
    throw new TheoryCreditError(400, 'note_too_long', 'Note must be 1000 characters or fewer')
  }

  return {
    previousSchoolName,
    previousSchoolNumber: number || null,
    theoryCompletedOn,
    note: note || null,
  }
}

export function parseReplaceReason(value: unknown, replacing: boolean): string | null {
  const reason = text(value)
  if (!replacing) return reason || null
  if (!reason) throw new TheoryCreditError(400, 'reason_required', 'Replacing a file needs a reason')
  if (reason.length > 500) throw new TheoryCreditError(400, 'reason_too_long', 'Reason must be 500 characters or fewer')
  return reason
}
