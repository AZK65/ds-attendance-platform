import { TheoryCreditError } from './errors'

export interface TheoryCreditFields {
  previousSchoolName: string
  theoryCompletedOn: null
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

export function parseTheoryCreditFields(input: {
  previousSchoolName: unknown
}): TheoryCreditFields {
  const previousSchoolName = text(input.previousSchoolName)
  if (!previousSchoolName) {
    throw new TheoryCreditError(400, 'school_required', 'Enter the previous school name')
  }
  if (previousSchoolName.length > 160) {
    throw new TheoryCreditError(400, 'school_too_long', 'School name must be 160 characters or fewer')
  }
  return { previousSchoolName, theoryCompletedOn: null }
}
