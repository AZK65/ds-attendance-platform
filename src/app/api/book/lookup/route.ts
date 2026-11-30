import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/db'
import { bookingTokenFromRequest } from '@/lib/booking-auth'
import { computeStudentProgress } from '@/lib/student-progress'

export async function POST(request: NextRequest) {
  try {
    const auth = bookingTokenFromRequest(request)
    if (!auth) return NextResponse.json({ error: 'Verification required.' }, { status: 401 })

    const { debug } = await request.json().catch(() => ({}))

    const identity = await prisma.student.findUnique({
      where: { id: auth.studentId },
      select: { name: true, phone: true, phoneAlt: true },
    })
    if (!identity) return NextResponse.json({ error: 'Student not found.' }, { status: 404 })

    const trimmedName = identity.name
    const trimmedPhone = auth.phone

    const phoneDigits = trimmedPhone.replace(/\D/g, '')

    const studentFields = {
      id: true,
      name: true,
      phone: true,
      phoneAlt: true,
      module1Date: true, module2Date: true, module3Date: true,
      module4Date: true, module5Date: true, module6Date: true,
      module7Date: true, module8Date: true, module9Date: true,
      module10Date: true, module11Date: true, module12Date: true,
      sortie1Date: true, sortie2Date: true, sortie3Date: true,
      sortie4Date: true, sortie5Date: true, sortie6Date: true,
      sortie7Date: true, sortie8Date: true, sortie9Date: true,
      sortie10Date: true, sortie11Date: true, sortie12Date: true,
      sortie13Date: true, sortie14Date: true, sortie15Date: true,
    } as const

    // Identity has already been verified by WhatsApp. Fetch only the student
    // named in the signed short-lived token; never scan or trust a posted ID.
    const verifiedStudent = await prisma.student.findUnique({
      where: { id: auth.studentId },
      select: studentFields,
    })
    const candidates = verifiedStudent ? [verifiedStudent] : []

    // Normalize a name for matching:
    //  - strip any "#1234" student-number suffix used in our DB
    //  - remove accents (diacritics)
    //  - collapse whitespace, lowercase
    const normalize = (s: string) =>
      s
        .replace(/#\s*\d+/g, '') // strip "#1111" style suffixes
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '') // drop combining accents
        .toLowerCase()
        .replace(/\s+/g, ' ')
        .trim()

    const needle = normalize(trimmedName)
    const needleParts = needle.split(' ').filter(Boolean)

    const nameMatch = candidates.find((c) => {
      const hay = normalize(c.name)
      if (hay.includes(needle)) return true
      // Every word the user typed must appear somewhere in the DB name
      return needleParts.every((part) => hay.includes(part))
    })

    if (!nameMatch) {
      return NextResponse.json(
        { matched: false, message: "We couldn't find a student matching that name and phone number. Please double-check, or contact the school." },
        { status: 404 }
      )
    }

    // The program maths (12 theory modules, 15 road classes, Teamup union,
    // implied-completion rules) lives in src/lib/student-progress.ts so the
    // staff agent answers from the same implementation.
    const debugOut = debug ? { events: [] as Array<{ title?: string; start: string; nums: number[] }> } : undefined
    const progress = await computeStudentProgress(nameMatch, phoneDigits, { debugOut })

    // Strip the "#1234" suffix from the name shown back to the student
    const displayName = nameMatch.name.replace(/\s*#\s*\d+\s*$/i, '').trim()

    return NextResponse.json({
      matched: true,
      student: {
        id: nameMatch.id,
        name: displayName,
      },
      completed: progress.completed,
      scheduled: progress.scheduled,
      remaining: progress.remaining,
      theoryCompleted: progress.theoryCompleted,
      sortieDates: progress.sortieDates,
      sortieUpcomingDates: progress.sortieUpcomingDates,
      moduleDates: progress.moduleDates,
      total: progress.total,
      sources: progress.sources,
      ...(debug ? { debug: debugOut } : {}),
    })
  } catch (error) {
    console.error('[Book Lookup] Error:', error)
    return NextResponse.json(
      { error: 'Lookup failed. Please try again.' },
      { status: 500 }
    )
  }
}
