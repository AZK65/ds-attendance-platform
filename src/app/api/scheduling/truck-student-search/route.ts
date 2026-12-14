import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/db'
import { staffUnauthorized } from '@/lib/saaq-attestations/http'
import { stripPhoneFormatting } from '@/lib/phone-normalize'
import { getTruckPhones, last10 } from '@/lib/truck-students'
import { rankStudentSuggestions, type StudentSuggestion } from '@/lib/truck-student-suggest'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// Name suggestions for Create Truck Classes. Truck students are listed first.
// Does not create or change any student or lesson.
export async function GET(request: NextRequest) {
  const denied = await staffUnauthorized(request)
  if (denied) return denied
  const q = (request.nextUrl.searchParams.get('q') || '').trim()
  if (q.length < 2) return NextResponse.json({ students: [] })
  try {
    const truckPhones = await getTruckPhones()
    const [registrations, members] = await Promise.all([
      prisma.studentRegistration.findMany({
        where: {
          status: { in: ['confirmed', 'submitted'] },
          OR: [
            { fullName: { contains: q } },
            { phoneNumber: { contains: q.replace(/\D/g, '') || q } },
          ],
        },
        select: { fullName: true, phoneNumber: true, vehicleType: true, externalId: true },
        take: 40,
      }),
      prisma.groupMember.findMany({
        where: {
          OR: [
            { contact: { name: { contains: q } } },
            { contact: { pushName: { contains: q } } },
            { phone: { contains: q.replace(/\D/g, '') || q } },
          ],
        },
        select: {
          phone: true,
          contact: { select: { name: true, pushName: true } },
          group: { select: { vehicleType: true } },
        },
        take: 40,
      }),
    ])
    const rows: StudentSuggestion[] = []
    for (const registration of registrations) {
      if (!registration.fullName || !registration.phoneNumber) continue
      const phone = stripPhoneFormatting(registration.phoneNumber)
      rows.push({
        name: registration.fullName,
        phone,
        vehicleType: registration.vehicleType === 'truck' || truckPhones.has(last10(phone)) ? 'truck' : 'car',
        externalStudentId: registration.externalId,
      })
    }
    for (const member of members) {
      const name = member.contact.name || member.contact.pushName || ''
      const phone = stripPhoneFormatting(member.phone)
      rows.push({
        name,
        phone,
        vehicleType: member.group.vehicleType === 'truck' || truckPhones.has(last10(phone)) ? 'truck' : 'car',
        externalStudentId: null,
      })
    }
    return NextResponse.json({ students: rankStudentSuggestions(q, rows) })
  } catch (error) {
    console.error('[truck-student-search] failed')
    return NextResponse.json({ error: 'Could not search students' }, { status: 500 })
  }
}
