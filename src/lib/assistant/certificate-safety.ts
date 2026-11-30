import { namesEqual, phoneLast10 } from '@/lib/student-match'

/** Require a verified existing profile before the certificate flow can overwrite it. */
export function certificateStudentMatches(
  selected: { name?: string | null; phone?: string | null },
  local: { name: string; phone?: string | null; phoneAlt?: string | null } | null,
): boolean {
  const phone = phoneLast10(selected.phone)
  return Boolean(local && phone.length === 10 && namesEqual(local.name, selected.name)
    && [local.phone, local.phoneAlt].some(value => phoneLast10(value) === phone))
}
