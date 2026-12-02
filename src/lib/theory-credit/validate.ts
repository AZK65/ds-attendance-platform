import { isFutureYmd, isValidYmd } from '@/lib/rsep1/values'
import { TheoryCreditError } from './errors'

export interface TheoryCreditFields {
  previousSchoolName: string
  theoryCompletedOn: string
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

export function parseTheoryCreditFields(input: {
  previousSchoolName: unknown
  theoryCompletedOn: unknown
}, now = new Date()): TheoryCreditFields {
  const previousSchoolName = text(input.previousSchoolName)
  if (!previousSchoolName) {
    throw new TheoryCreditError(400, 'school_required', 'Enter the previous school name')
  }
  if (previousSchoolName.length > 160) {
    throw new TheoryCreditError(400, 'school_too_long', 'School name must be 160 characters or fewer')
  }

  const theoryCompletedOn = text(input.theoryCompletedOn)
  if (!isValidYmd(theoryCompletedOn)) {
    throw new TheoryCreditError(400, 'invalid_date', 'Theory completed date must be a real day, written YYYY-MM-DD')
  }
  if (isFutureYmd(theoryCompletedOn, now)) {
    throw new TheoryCreditError(400, 'future_date', 'Theory completed date cannot be in the future')
  }

  return { previousSchoolName, theoryCompletedOn }
}
