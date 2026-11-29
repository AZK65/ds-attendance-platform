import { prisma } from '@/lib/db'
import { searchStudents } from '@/lib/external-db'
import { phoneLast10 } from '@/lib/student-match'
import type { GroupHit, StudentHit } from './types'

function clip(value: string | null | undefined): string | null {
  const trimmed = value?.trim()
  return trimmed ? trimmed : null
}

function profilePhoto(value: string | null | undefined): string | null {
  if (!value?.startsWith('data:image/')) return null
  if (/signature/i.test(value.slice(0, 80))) return null
  if (value.length > 160_000) return null
  return value
}

export async function listAssistantGroups(): Promise<GroupHit[]> {
  const groups = await prisma.group.findMany({
    where: { archivedAt: null },
    orderBy: { name: 'asc' },
    select: { id: true, name: true, vehicleType: true, participantCount: true },
  })
  return groups.map(group => ({
    id: group.id,
    name: group.name,
    vehicleType: group.vehicleType,
    participantCount: group.participantCount,
  }))
}

async function schoolRecords(query: string): Promise<StudentHit[]> {
  // Isolated UI runs must not open the school MySQL connection. Production
  // leaves this unset, so lookup uses the same read as the students page.
  if (process.env.QAZI_DISABLE_BACKGROUND_JOBS === '1') return []
  try {
    const rows = await searchStudents(query)
    return rows.slice(0, 8).map(row => ({
      id: `school-${row.student_id}`,
      name: row.full_name,
      phone: clip(row.phone_number),
      email: clip(row.email),
      detail: [row.city, row.status].filter(Boolean).join(' · ') || 'School record',
      href: `/students/${row.student_id}`,
      source: 'school' as const,
    }))
  } catch (error) {
    console.error('[assistant] school record search failed:', error instanceof Error ? error.message : 'unknown')
    return []
  }
}

export async function lookupStudents(query: string): Promise<StudentHit[]> {
  const term = query.trim()
  if (term.length < 2) return []

  const [localStudents, contacts, school] = await Promise.all([
    prisma.student.findMany({
      where: {
        OR: [
          { name: { contains: term } },
          { phone: { contains: term } },
          { email: { contains: term } },
        ],
      },
      orderBy: { updatedAt: 'desc' },
      take: 8,
    }),
    prisma.contact.findMany({
      where: {
        OR: [
          { name: { contains: term } },
          { pushName: { contains: term } },
          { phone: { contains: term } },
        ],
      },
      include: {
        groups: {
          take: 3,
          include: { group: { select: { name: true } } },
        },
      },
      orderBy: { updatedAt: 'desc' },
      take: 8,
    }),
    schoolRecords(term),
  ])

  const local: StudentHit[] = localStudents.map(student => ({
    id: `local-${student.id}`,
    name: student.name,
    phone: clip(student.phone),
    email: clip(student.email),
    detail: 'Saved in the app',
    href: null,
    image: profilePhoto(student.avatarImage),
    source: 'local',
  }))

  const fromContacts: StudentHit[] = contacts.map(contact => {
    const groups = contact.groups.map(member => member.group.name).filter(Boolean)
    return {
      id: `contact-${contact.id}`,
      name: contact.name || contact.pushName || contact.phone,
      phone: clip(contact.phone),
      email: null,
      detail: groups.length > 0 ? groups.join(', ') : 'WhatsApp contact',
      href: null,
      source: 'contact',
    }
  })

  const seen = new Set<string>()
  const merged: StudentHit[] = []
  for (const hit of [...school, ...local, ...fromContacts]) {
    const key = phoneLast10(hit.phone) || `${hit.source}:${hit.name.toLowerCase()}`
    if (seen.has(key)) continue
    seen.add(key)
    merged.push(hit)
    if (merged.length >= 12) break
  }
  return merged
}
