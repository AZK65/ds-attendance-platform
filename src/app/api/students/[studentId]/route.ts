import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/db'
import { getStudentById } from '@/lib/external-db'
import { findExamAttemptsForStudent, findInvoicesForStudent } from '@/lib/invoice-lookup'
import { studentBillingSummary } from '@/lib/invoice-billing'
import { findBestLocalStudent } from '@/lib/local-student-lookup'
import { findStudentPaperExams } from '@/lib/paper-exam-profile'

// GET /api/students/[studentId] — Get full student profile from MySQL + SQLite
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ studentId: string }> }
) {
  const { studentId } = await params
  const id = parseInt(studentId)

  if (isNaN(id)) {
    return NextResponse.json({ error: 'Invalid student ID' }, { status: 400 })
  }

  try {
    // Fetch from MySQL. A Class 1 registration can still open a profile when
    // that database has no row, so the practical plan is reachable in dev
    // and after a roster miss. Class 5 keeps the not-found response.
    let dbStudent: Awaited<ReturnType<typeof getStudentById>> = null
    try {
      dbStudent = await getStudentById(id)
    } catch (error) {
      console.error('[students] school database unavailable')
      // A missing dev connection can still open a Class 1 registration.
      // A production outage keeps the error so empty invoices are not shown as fact.
      if (process.env.NODE_ENV !== 'production') {
        const local = await localTruckProfile(id)
        if (local) return NextResponse.json(local)
      }
      throw error
    }
    if (!dbStudent) {
      const local = await localTruckProfile(id)
      if (local) return NextResponse.json(local)
      return NextResponse.json({ error: 'Student not found' }, { status: 404 })
    }

    // Fetch local data (invoices, certificates, group memberships)
    const phone = dbStudent.phone_number?.replace(/\D/g, '') || ''
    const phoneSearch = phone.length > 10 ? phone.slice(-10) : phone
    const identity = {
      externalStudentId: id,
      phone: dbStudent.phone_number,
      name: dbStudent.full_name,
    }

    const [localStudent, invoices, groupMemberships, examAttempts, paperExams] = await Promise.all([
      // Local Student row (certificates). Same identity rule as invoices:
      // phone last-10, or exact name only when there is no phone.
      findBestLocalStudent({ phone: dbStudent.phone_number, name: dbStudent.full_name }),
      findInvoicesForStudent(identity),
      // Group memberships
      phoneSearch.length >= 7
        ? prisma.groupMember.findMany({
            where: { phone: { contains: phoneSearch } },
            include: {
              contact: true,
              group: { select: { id: true, name: true, moduleNumber: true, vehicleType: true } },
            },
          })
        : [],
      findExamAttemptsForStudent(identity),
      findStudentPaperExams(identity),
    ])

    // Invoice summary — only this student's invoices. A negative stored balance is owed as $0.
    const totalInvoiced = invoices.reduce((s, inv) => s + inv.total, 0)
    const billing = await studentBillingSummary(identity)

    // Pull the original StudentRegistration (online registration source) so we can
    // surface the SAAQ 6224A medical declaration + signature on the profile.
    const registration = await prisma.studentRegistration.findFirst({
      where: {
        OR: [
          { externalId: id },
          ...(phoneSearch.length >= 7 ? [{ phoneNumber: { contains: phoneSearch } }] : []),
        ],
        status: { in: ['confirmed', 'submitted'] },
      },
      orderBy: { createdAt: 'desc' },
    })

    // Car vs truck: prefer what the student picked at online registration,
    // else infer from group membership (a truck group means truck student),
    // else default to car.
    const vehicleType =
      registration?.vehicleType ||
      (groupMemberships.some(gm => gm.group.vehicleType === 'truck') ? 'truck' : 'car')

    return NextResponse.json({
      student: dbStudent,
      vehicleType,
      registration: registration ? {
        id: registration.id,
        medical: registration.medical,
        signatureImage: registration.signatureImage,
        permitImage: registration.permitImage,
        idImage: registration.idImage,
        submittedAt: registration.submittedAt,
        confirmedAt: registration.confirmedAt,
      } : null,
      localStudent: localStudent ? {
        id: localStudent.id,
        email: localStudent.email,
        avatarImage: localStudent.avatarImage,
        certificates: localStudent.certificates.map(c => ({
          id: c.id,
          certificateType: c.certificateType,
          contractNumber: c.contractNumber,
          attestationNumber: c.attestationNumber,
          generatedAt: c.generatedAt,
        })),
      } : null,
      invoices: invoices.map(inv => ({
        id: inv.id,
        invoiceNumber: inv.invoiceNumber,
        invoiceDate: inv.invoiceDate,
        total: inv.total,
        paymentStatus: inv.paymentStatus,
        lineItems: inv.lineItems,
        studentName: inv.studentName,
        studentPhone: inv.studentPhone,
        externalStudentId: inv.externalStudentId,
        createdAt: inv.createdAt,
      })),
      groups: groupMemberships.map(gm => ({
        groupId: gm.groupId,
        groupName: gm.group.name,
        moduleNumber: gm.group.moduleNumber,
      })),
      exams: examAttempts.map(ea => ({
        id: ea.id,
        examCode: ea.exam.code,
        groupName: ea.exam.groupName,
        score: ea.score,
        passed: ea.passed,
        totalQuestions: 24,
        startedAt: ea.startedAt,
        submittedAt: ea.submittedAt,
        timeExpired: ea.timeExpired,
      })),
      paperExams,
      summary: {
        totalInvoiced: Math.round(totalInvoiced * 100) / 100,
        ...billing,
        invoiceCount: invoices.length,
        certificateCount: localStudent?.certificates.length || 0,
        groupCount: groupMemberships.length,
      },
    })
  } catch (error) {
    console.error('Error fetching student profile:', error)
    return NextResponse.json(
      { error: 'Failed to fetch student', details: error instanceof Error ? error.message : 'Unknown error' },
      { status: 500 }
    )
  }
}

// PATCH /api/students/[studentId] — update fields on the local SQLite
// Student record that's linked to the MySQL student. Currently only
// supports `email`. Creates the SQLite row if it doesn't exist yet so
// admins can add an email to any DB-matched student.
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ studentId: string }> }
) {
  const { studentId } = await params
  const id = parseInt(studentId)
  if (isNaN(id)) {
    return NextResponse.json({ error: 'Invalid student ID' }, { status: 400 })
  }

  try {
    const body = await request.json() as { email?: string | null }
    const newEmail = typeof body.email === 'string' ? body.email.trim() : body.email
    if (newEmail === undefined) {
      return NextResponse.json({ error: 'Nothing to update' }, { status: 400 })
    }

    const dbStudent = await getStudentById(id)
    if (!dbStudent) {
      return NextResponse.json({ error: 'Student not found in DB' }, { status: 404 })
    }

    const phoneDigits = (dbStudent.phone_number || '').replace(/\D/g, '')
    const phoneSearch = phoneDigits.length > 10 ? phoneDigits.slice(-10) : phoneDigits
    const licence = dbStudent.permit_number?.trim() || null

    // Find existing local Student — by licence first, then phone, then name.
    let local = null as Awaited<ReturnType<typeof prisma.student.findFirst>>
    if (licence) {
      local = await prisma.student.findFirst({ where: { licenceNumber: licence } })
    }
    if (!local && phoneSearch.length >= 7) {
      local = await prisma.student.findFirst({ where: { phone: { contains: phoneSearch } } })
    }
    if (!local && dbStudent.full_name) {
      local = await prisma.student.findFirst({ where: { name: dbStudent.full_name } })
    }

    if (local) {
      const updated = await prisma.student.update({
        where: { id: local.id },
        data: { email: newEmail || null },
      })
      return NextResponse.json({ ok: true, student: { id: updated.id, email: updated.email } })
    }

    // No local row yet — create one with just enough data so the email can
    // be stored alongside (and so future generation flows merge into the
    // same row instead of spawning a duplicate).
    const created = await prisma.student.create({
      data: {
        name: dbStudent.full_name || `Student ${id}`,
        phone: dbStudent.phone_number || null,
        licenceNumber: licence,
        email: newEmail || null,
      },
    })
    return NextResponse.json({ ok: true, student: { id: created.id, email: created.email } })
  } catch (error) {
    console.error('PATCH /api/students/[studentId] failed:', error)
    return NextResponse.json(
      { error: 'Failed to update student', details: error instanceof Error ? error.message : 'Unknown error' },
      { status: 500 }
    )
  }
}

async function localTruckProfile(externalStudentId: number) {
  const registration = await prisma.studentRegistration.findFirst({
    where: { externalId: externalStudentId, vehicleType: 'truck', status: { in: ['confirmed', 'submitted'] } },
    orderBy: { createdAt: 'desc' },
  })
  if (!registration) return null
  const digits = (registration.phoneNumber || '').replace(/\D/g, '')
  const phoneSearch = digits.length >= 10 ? digits.slice(-10) : digits
  const memberships = phoneSearch.length >= 7
    ? await prisma.groupMember.findMany({
        where: { phone: { contains: phoneSearch } },
        include: { group: { select: { id: true, name: true, moduleNumber: true } } },
      })
    : []
  return {
    student: {
      student_id: externalStudentId,
      full_name: registration.fullName || 'Student',
      phone_number: registration.phoneNumber || '',
      permit_number: registration.permitNumber || '',
      full_address: registration.fullAddress || '',
      city: registration.city || '',
      postal_code: registration.postalCode || '',
      email: registration.email || '',
      dob: registration.dob || '',
      status: 'Active',
      contract_number: 0,
      user_defined_contract_number: null,
    },
    vehicleType: 'truck',
    registration: {
      id: registration.id,
      medical: registration.medical,
      signatureImage: registration.signatureImage,
      permitImage: registration.permitImage,
      idImage: registration.idImage,
      submittedAt: registration.submittedAt,
      confirmedAt: registration.confirmedAt,
    },
    localStudent: null,
    invoices: [],
    groups: memberships.map(member => ({
      groupId: member.groupId,
      groupName: member.group.name,
      moduleNumber: member.group.moduleNumber,
    })),
    exams: [],
    paperExams: [],
    summary: {
      totalInvoiced: 0,
      totalPaid: 0,
      openBalance: 0,
      creditBalance: 0,
      needsReview: false,
      invoiceCount: 0,
      certificateCount: 0,
      groupCount: memberships.length,
    },
  }
}
