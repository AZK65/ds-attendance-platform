import { phoneLast10 } from '@/lib/student-match'

/** Created on the roster, or enrolled by registration, on or after `since`. */
export function enrolledInLastYear(
  person: { phone: string; createdOn: string | null },
  registrations: Array<{ phoneNumber: string | null; createdAt: Date; confirmedAt: Date | null }>,
  since: string,
): boolean {
  if (person.createdOn && person.createdOn >= since) return true
  return registrations.some(registration => {
    if (phoneLast10(registration.phoneNumber) !== person.phone) return false
    const day = (registration.confirmedAt || registration.createdAt).toISOString().slice(0, 10)
    return day >= since
  })
}
