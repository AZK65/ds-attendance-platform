/**
 * Fictional local data for the owner dashboard. Not for production.
 * Usage: DATABASE_URL=file:/tmp/qazi-dashboard.db npx tsx scripts/seed-dashboard-demo.ts
 */
import { prisma } from '../src/lib/db'
import { ensureExpenseCategories } from '../src/lib/dashboard/categories'
import { cleanMerchant, fileFingerprint, rowFingerprint } from '../src/lib/dashboard/merchant'

const students = [
  { name: 'Amira Malik', phone: '5145550101', program: 'car', created: '2026-04-12' },
  { name: 'Samir Khan', phone: '5145550102', program: 'truck', created: '2026-07-03' },
  { name: 'Julie Park', phone: '5145550103', program: 'car', created: '2026-05-18' },
  { name: 'Noah Berger', phone: '5145550104', program: 'truck', created: '2026-08-09' },
  { name: 'Leila Tran', phone: '5145550105', program: 'car', created: '2026-06-21' },
  { name: 'Rami Daoud', phone: '5145550106', program: 'car', created: '2026-03-28' },
  { name: 'Hana Said', phone: '5145550107', program: 'truck', created: '2026-09-14' },
  { name: 'Omar Nasser', phone: '5145550108', program: 'car', created: '2026-11-02' },
  { name: 'Maya Chen', phone: '5145550109', program: 'car', created: '2026-12-04' },
  { name: 'Leo Martin', phone: '5145550110', program: 'truck', created: '2026-12-11' },
]

async function main() {
  await ensureExpenseCategories()
  await prisma.certificateSettings.upsert({
    where: { id: 'default' },
    update: { nextAttestationNumber: 1805, attestationNumberEnd: 1999 },
    create: { id: 'default', nextAttestationNumber: 1805, attestationNumberEnd: 1999 },
  })

  const carGroup = await prisma.group.upsert({
    where: { id: 'demo-car' },
    update: { name: 'Qazi Car Evening', vehicleType: 'car' },
    create: { id: 'demo-car', name: 'Qazi Car Evening', vehicleType: 'car' },
  })
  const truckGroup = await prisma.group.upsert({
    where: { id: 'demo-truck' },
    update: { name: 'Qazi Truck 002', vehicleType: 'truck' },
    create: { id: 'demo-truck', name: 'Qazi Truck 002', vehicleType: 'truck' },
  })

  for (const [index, student] of students.entries()) {
    const contact = await prisma.contact.upsert({
      where: { id: `demo-contact-${index}` },
      update: { name: student.name, phone: student.phone },
      create: { id: `demo-contact-${index}`, name: student.name, phone: student.phone },
    })
    const group = student.program === 'truck' ? truckGroup : carGroup
    await prisma.groupMember.upsert({
      where: { groupId_contactId: { groupId: group.id, contactId: contact.id } },
      update: { phone: student.phone },
      create: { groupId: group.id, contactId: contact.id, phone: student.phone },
    })
    await prisma.studentRegistration.create({
      data: {
        status: 'confirmed',
        vehicleType: student.program,
        fullName: student.name,
        phoneNumber: student.phone,
        paymentStatus: index < 2 ? 'cash-pending' : 'captured',
        confirmedAt: new Date(`${student.created}T15:00:00Z`),
        createdAt: new Date(`${student.created}T15:00:00Z`),
        expiresAt: new Date('2027-12-31T00:00:00Z'),
      },
    })
    if (student.program === 'car') {
      await prisma.student.create({
        data: {
          name: student.name,
          phone: student.phone,
          module1Date: '2026-06-01',
          module2Date: '2026-06-08',
          module3Date: '2026-06-15',
          module4Date: '2026-06-22',
          module5Date: '2026-06-29',
          module6Date: index === 0 ? null : '2026-07-06',
          sortie1Date: index > 2 ? '2026-09-01' : null,
          sortie2Date: index > 3 ? '2026-09-08' : null,
        },
      })
    }
  }

  const months = [
    ['2026-03', 3518, 1159],
    ['2026-04', 4175, 5695],
    ['2026-05', 6754, 2629],
    ['2026-06', 4454, 3200],
    ['2026-07', 5227, 9261],
    ['2026-08', 25726, 5650],
    ['2026-09', 19391, 10336],
    ['2026-10', 16618, 6557],
    ['2026-11', 15368, 9893],
    ['2026-12', 19057, 4525],
  ] as const

  let n = 1
  for (const [month, card, cash] of months) {
    await prisma.invoice.create({
      data: {
        invoiceNumber: `DEMO-${n++}`,
        studentName: 'Amira Malik',
        studentPhone: '5145550101',
        invoiceDate: `${month}-08`,
        lineItems: JSON.stringify([{ description: 'Class 5 course', quantity: 1, unitPrice: card }]),
        subtotal: card,
        total: card,
        paymentMethod: 'card',
        paymentStatus: 'paid',
      },
    })
    await prisma.invoice.create({
      data: {
        invoiceNumber: `DEMO-${n++}`,
        studentName: 'Samir Khan',
        studentPhone: '5145550102',
        invoiceDate: `${month}-16`,
        lineItems: JSON.stringify([{ description: 'Class 1 truck course', quantity: 1, unitPrice: cash }]),
        subtotal: cash,
        total: cash,
        paymentMethod: 'cash',
        paymentStatus: 'paid',
      },
    })
  }
  await prisma.invoice.create({
    data: {
      invoiceNumber: `DEMO-${n++}`,
      studentName: 'Julie Park',
      studentPhone: '5145550103',
      invoiceDate: '2026-11-20',
      lineItems: JSON.stringify([{ description: 'Class 5 installment', quantity: 1, unitPrice: 1000 }]),
      subtotal: 1000,
      total: 1000,
      paymentMethod: 'e-transfer',
      paymentStatus: 'paid',
    },
  })

  const weekEvents = [
    ['Truck Class 4 - Samir Khan', '2026-12-22T14:00:00', 'Phone: 5145550102\nStudent: Samir Khan'],
    ['Truck Class 5 - Noah Berger', '2026-12-23T16:00:00', 'Phone: 5145550104\nStudent: Noah Berger'],
    ['Session 3 (In-Car)', '2026-12-22T10:00:00', 'Phone: 5145550105\nStudent: Leila Tran'],
    ['Session 4 (In-Car)', '2026-12-24T10:00:00', 'Phone: 5145550108\nStudent: Omar Nasser'],
    ['Session 2 (In-Car)', '2026-12-26T11:00:00', 'Phone: 5145550109\nStudent: Maya Chen'],
    ['Truck Exam - Hana Said', '2026-12-23T09:00:00', 'Phone: 5145550107\nStudent: Hana Said'],
    ['Class 1 Theory 8', '2026-12-22T18:00:00', 'Qazi Truck 002'],
    ['Module 7', '2026-12-23T18:00:00', 'Qazi Car Evening'],
    ['Module 8', '2026-12-25T18:00:00', 'Qazi Car Evening'],
  ] as const
  for (const [index, event] of weekEvents.entries()) {
    await prisma.teamupEventSnapshot.upsert({
      where: { eventId: `demo-week-${index}` },
      update: { title: event[0], startDt: event[1], endDt: event[1], notes: event[2] },
      create: { eventId: `demo-week-${index}`, title: event[0], startDt: event[1], endDt: event[1], notes: event[2] },
    })
  }

  // One truck student with 25 signed practical classes and no exam.
  for (let i = 1; i <= 25; i++) {
    const day = String(Math.min(i, 28)).padStart(2, '0')
    const start = `2026-10-${day}T14:00:00`
    const eventId = `demo-practical-${i}`
    await prisma.teamupEventSnapshot.upsert({
      where: { eventId },
      update: {},
      create: {
        eventId,
        title: `Truck Class ${i} - Leo Martin`,
        startDt: start,
        endDt: `2026-10-${day}T16:00:00`,
        notes: 'Phone: 5145550110\nStudent: Leo Martin',
      },
    })
    await prisma.classSignature.create({
      data: {
        eventId,
        studentPhone: '5145550110',
        studentName: 'Leo Martin',
        sessionLabel: `Truck Class ${i}`,
        signatureDataUrl: 'data:image/png;base64,aaa',
        signedAt: new Date(`${start}Z`),
      },
    })
  }

  await prisma.messageLog.createMany({
    data: [
      { type: 'group-reminder', to: 'demo', toName: 'Qazi Car Evening', message: 'Reminder', status: 'failed', error: 'not delivered', createdAt: new Date('2026-12-10T12:00:00Z') },
      { type: 'class-scheduled', to: '5145550101', toName: 'Amira Malik', message: 'Class', status: 'failed', error: 'not delivered', createdAt: new Date('2026-12-12T12:00:00Z') },
    ],
  })

  for (let i = 0; i < 8; i++) {
    await prisma.certificate.create({
      data: {
        studentId: (await prisma.student.findFirstOrThrow({ where: { phone: '5145550103' } })).id,
        certificateType: 'phase1',
        attestationNumber: String(1700 + i),
        generatedAt: new Date('2026-11-15T12:00:00Z'),
      },
    })
  }

  const categories = await prisma.expenseCategory.findMany()
  const bySlug = new Map(categories.map(category => [category.slug, category]))
  const csvRows = [
    ['2026-12-01', 'LOYER IMMEUBLE 4400 – RENT', -320000, 'rent'],
    ['2026-12-02', 'CLOVER DEPOSIT 120226', 481240, 'clover-deposit'],
    ['2026-12-03', 'PETRO-CANADA 4412 LAVAL', -18620, 'fuel'],
    ['2026-12-04', 'VIREMENT INTERAC – INSTRUCTOR', -132500, 'instructor-pay'],
    ['2026-12-05', 'INTACT ASSURANCE', -122500, 'insurance'],
    ['2026-12-08', 'META ADS / FACEBOOK', -49000, 'ads'],
    ['2026-12-10', 'GARAGE PNEUS RIVE-NORD', -74280, 'maintenance'],
    ['2026-12-11', 'SAAQ – FRAIS ATTESTATIONS', -32000, 'saaq-fees'],
    ['2026-12-12', 'CANADIAN TIRE #312', -12847, null],
    ['2026-12-16', 'ESSO CIRCLE K', -16490, 'fuel'],
  ] as const

  const upload = await prisma.statementUpload.create({
    data: {
      accountName: 'Operating',
      fileName: 'december-2026.csv',
      fileFingerprint: fileFingerprint(Buffer.from('demo-december')),
      periodStart: '2026-12-01',
      periodEnd: '2026-12-16',
      rowCount: csvRows.length,
    },
  })
  for (const row of csvRows) {
    const category = row[3] ? bySlug.get(row[3]) : null
    await prisma.bankTransaction.create({
      data: {
        uploadId: upload.id,
        accountName: 'Operating',
        postedOn: row[0],
        description: row[1],
        merchantKey: cleanMerchant(row[1]),
        amountCents: row[2],
        rowFingerprint: rowFingerprint({ accountName: 'Operating', postedOn: row[0], description: row[1], amountCents: row[2] }),
        categoryId: category?.id ?? null,
        categorySource: category ? 'auto' : 'none',
        needsReview: !category,
      },
    })
  }

  console.log('Seeded fictional dashboard data')
}

main().finally(() => prisma.$disconnect())
