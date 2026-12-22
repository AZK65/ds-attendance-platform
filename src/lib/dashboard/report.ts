import { prisma } from '@/lib/db'
import { phoneLast10 } from '@/lib/student-match'
import {
  currentMonthRange,
  formatDayRange,
  inRange,
  monthKey,
  monthLabel,
  monthsBefore,
  monthsBetween,
  percentChange,
  previousMonthRange,
  torontoToday,
  weekBounds,
  type DateRange,
} from '@/lib/dashboard/dates'
import { buildMoneyMonths, loadPaidInvoices, sumMoney } from '@/lib/dashboard/money'
import { buildPeople, loadProgramSignals, type DashboardPerson } from '@/lib/dashboard/people'
import { classifyPhone, invoiceLineText, invoicePaidFor, paymentMethodLabel, programMatches, registrationPaymentOpen, type ProgramFilter } from '@/lib/dashboard/program'
import { enrolledInLastYear } from '@/lib/dashboard/recent'
import {
  buildCarProgress,
  carStage,
  loadFinishedTruckIds,
  loadTruckProgress,
  truckStage,
} from '@/lib/dashboard/progress'
import {
  classifyWeekEvent,
  eventDay,
  isCarRoadTest,
  loadDashboardEvents,
  phonesInText,
  type DashboardEvent,
} from '@/lib/dashboard/calendar'
import { isTheoryClass, isTruckClass } from '@/lib/car-class-gap'
import { isTruckRoadExam } from '@/lib/truck-practical-progress'

export interface AttentionItem {
  id: string
  name: string
  detail: string
  href: string | null
}

const RECENT_MONTHS = 12

function recentSince(today: string): string {
  return monthsBefore(today, RECENT_MONTHS)
}

function daysBetween(from: string, to: string): number {
  const start = new Date(`${from}T12:00:00Z`).getTime()
  const end = new Date(`${to}T12:00:00Z`).getTime()
  return Math.round((end - start) / 86_400_000)
}

function theoryCountForTruck(person: DashboardPerson, events: DashboardEvent[], today: string): { done: number; last: string | null; next: string | null } {
  const days = new Set<string>()
  let last: string | null = null
  let next: string | null = null
  for (const event of events) {
    if (!/^Class 1 Theory/i.test(event.title.trim()) && !(isTheoryClass(event.title, event.notes) && isTruckClass(event.title, event.notes))) continue
    const day = eventDay(event.start)
    const phones = phonesInText(`${event.title}\n${event.notes}`)
    const groupHit = person.groupNames.some(name => name && event.title.toLowerCase().includes(name.toLowerCase()))
    if (!phones.includes(person.phone) && !groupHit) continue
    if (day > today) {
      if (!next || day < next) next = day
    } else {
      days.add(day)
      if (!last || day > last) last = day
    }
  }
  return { done: Math.min(15, days.size), last, next }
}

async function shared(range: DateRange, program: ProgramFilter) {
  const signals = await loadProgramSignals()
  const [{ people, rosterAvailable }, events, truckStudents, finishedIds] = await Promise.all([
    buildPeople(signals),
    loadDashboardEvents(range.start, weekBounds(torontoToday()).end),
    loadTruckProgress(),
    loadFinishedTruckIds(),
  ])
  const car = await buildCarProgress(people, events)
  const truckByPhone = new Map(truckStudents.map(student => [phoneLast10(student.phone), student]))
  return { signals, people, rosterAvailable, events, truckStudents, truckByPhone, finishedIds, car, program }
}

export async function buildOverview(range: DateRange, program: ProgramFilter, now = new Date()) {
  const today = torontoToday(now)
  const data = await shared(range, program)
  const thisMonth = currentMonthRange(now)
  const lastMonth = previousMonthRange(now)

  const [thisMoney, lastMoney] = await Promise.all([
    buildMoneyMonths({ start: thisMonth.start, end: thisMonth.end, program, signals: data.signals }),
    buildMoneyMonths({ start: lastMonth.start, end: lastMonth.end, program, signals: data.signals }),
  ])
  const chart = await buildMoneyMonths({ start: range.start, end: range.end, program, signals: data.signals })
  const thisTotals = sumMoney(thisMoney)
  const lastTotals = sumMoney(lastMoney)

  const visible = data.people.filter(person => programMatches(person.program, program))
  const newThis = visible.filter(person => person.createdOn && inRange(person.createdOn, thisMonth.start, thisMonth.end)).length
  const newLast = visible.filter(person => person.createdOn && inRange(person.createdOn, lastMonth.start, lastMonth.end)).length

  const activeNow = countActive(visible, data, today)
  const lastMonthEnd = lastMonth.end
  const activeLast = countActive(visible, data, lastMonthEnd)

  const unpaid = data.signals.registrations.filter(registration => {
    if (registration.status !== 'confirmed') return false
    if (!registrationPaymentOpen(registration.paymentStatus)) return false
    const vehicle = registration.vehicleType === 'truck' ? 'class1' : 'class5'
    return programMatches(vehicle, program)
  })
  const cardPending = unpaid.filter(row => (row.paymentStatus || '').includes('card') || row.paymentStatus === 'checkout_pending' || row.paymentStatus === 'authorized' || row.paymentStatus === 'failed').length
  const cashPending = unpaid.filter(row => (row.paymentStatus || '').includes('cash')).length

  const sinceYear = recentSince(today)
  const missingPhase1 = program === 'class1' ? [] : visible.flatMap(person => {
    if (!enrolledInLastYear(person, data.signals.registrations, sinceYear)) return []
    if (person.program !== 'class5' && person.program !== 'unknown') return []
    if (person.program === 'unknown' && program === 'class5') return []
    const progress = data.car.get(person.phone)
    if (!progress || progress.modules.size < 5 || progress.phase1 || progress.full) return []
    return [{
      id: person.key,
      name: person.name,
      detail: `${progress.modules.size} theory modules, no certificate on file · check`,
      href: person.profileHref,
    }]
  })

  const ready = program === 'class5' ? [] : data.truckStudents.flatMap(student => {
    const examTaken = student.roadTestAt != null && !student.roadTestUpcoming
    const examBooked = student.roadTestUpcoming || student.retakeBooked
    if (student.done < 25 || examTaken || examBooked || student.status === 'done') return []
    const person = data.people.find(item => item.phone === phoneLast10(student.phone))
    return [{
      id: student.id,
      name: student.name || person?.name || 'Student',
      detail: `${student.done} practical classes done, no exam booked`,
      href: student.profileHref || person?.profileHref || null,
    }]
  })

  const settings = await prisma.certificateSettings.findUnique({ where: { id: 'default' } })
  const remaining = settings
    ? Math.max(0, settings.attestationNumberEnd - settings.nextAttestationNumber + 1)
    : null
  const since = new Date(`${today}T12:00:00Z`)
  since.setUTCDate(since.getUTCDate() - 60)
  const issued = await prisma.certificate.count({
    where: {
      attestationNumber: { not: null },
      generatedAt: { gte: since },
    },
  })
  const monthlyPace = issued / 2
  const monthsLeft = remaining != null && monthlyPace > 0 ? Math.round((remaining / monthlyPace) * 10) / 10 : null
  const barcodeLow = remaining != null && (remaining <= 40 || (monthsLeft != null && monthsLeft <= 3))

  const failedSince = new Date(now.getTime() - 30 * 86_400_000)
  const failed = await prisma.messageLog.findMany({
    where: { status: 'failed', createdAt: { gte: failedSince } },
    orderBy: { createdAt: 'desc' },
    select: { id: true, type: true, toName: true, to: true, createdAt: true, error: true },
  })
  const failedByType = new Map<string, number>()
  for (const row of failed) failedByType.set(row.type, (failedByType.get(row.type) || 0) + 1)

  const week = weekBounds(today)
  const weekCounts = {
    classes: { total: 0, truck: 0, car: 0 },
    road: { total: 0, truck: 0, car: 0 },
    theory: { total: 0, truck: 0, car: 0 },
  }
  for (const event of data.events) {
    const day = eventDay(event.start)
    if (day < week.start || day > week.end) continue
    const classified = classifyWeekEvent(event)
    if (!classified) continue
    if (program === 'class1' && classified.program !== 'class1') continue
    if (program === 'class5' && classified.program !== 'class5') continue
    const bucket = classified.kind === 'class' ? weekCounts.classes : classified.kind === 'road' ? weekCounts.road : weekCounts.theory
    bucket.total += 1
    if (classified.program === 'class1') bucket.truck += 1
    else bucket.car += 1
  }

  const firstInvoice = chart.find(row => row.revenue > 0)
  const paid = await loadPaidInvoices()
  const recentPayments = paid
    .filter(invoice => inRange(invoice.invoiceDate, range.start, range.end))
    .map(invoice => {
      const programName = classifyPhone(invoice.studentPhone, data.signals, invoiceLineText(invoice.lineItems))
      return { invoice, programName }
    })
    .filter(row => programMatches(row.programName, program))
    .sort((a, b) => b.invoice.invoiceDate.localeCompare(a.invoice.invoiceDate) || b.invoice.createdAt.getTime() - a.invoice.createdAt.getTime())
    .slice(0, 10)
    .map(row => ({
      id: row.invoice.id,
      name: row.invoice.studentName || 'Customer',
      program: row.programName,
      method: paymentMethodLabel(row.invoice.paymentMethod, row.invoice.cloverPaid),
      paidFor: invoicePaidFor(row.invoice.lineItems),
      amount: Math.round(row.invoice.total * 100) / 100,
      date: row.invoice.invoiceDate.slice(0, 10),
    }))

  return {
    range,
    program,
    kpis: {
      revenue: thisTotals.revenue,
      revenueChange: percentChange(thisTotals.revenue, lastTotals.revenue),
      profit: thisTotals.profit,
      profitChange: percentChange(thisTotals.profit, lastTotals.profit),
      expensesRecorded: thisTotals.expenses > 0 || lastTotals.expenses > 0,
      activeStudents: activeNow,
      activeChange: activeNow - activeLast,
      newStudents: newThis,
      newChange: newThis - newLast,
      compareLabel: lastMonth.label,
    },
    revenueByMonth: chart.map(row => ({ month: row.month, label: monthLabel(row.month), revenue: row.revenue })),
    chartNote: firstInvoice
      ? `Invoices start in ${monthLabel(firstInvoice.month, true)}. ${monthLabel(monthKey(today))} is month to date.`
      : 'No paid invoices in this range.',
    recentPayments,
    attention: [
      {
        key: 'unpaid',
        count: unpaid.length,
        title: program === 'class5' ? 'Car registrations unpaid' : program === 'class1' ? 'Truck registrations unpaid' : 'Registrations unpaid',
        detail: `${cardPending} card pending · ${cashPending} cash pending`,
        items: unpaid.map(row => ({
          id: row.id,
          name: row.fullName || 'Registration',
          detail: `${row.vehicleType === 'truck' ? 'Class 1' : 'Class 5'} · ${row.paymentStatus || 'payment pending'}`,
          href: '/students',
        })),
      },
      {
        key: 'phase1',
        count: missingPhase1.length,
        title: 'Car students possibly missing a phase 1 certificate',
        detail: 'Last 12 months · 5 or more theory modules done, no certificate on file · check',
        items: missingPhase1,
      },
      {
        key: 'road',
        count: ready.length,
        title: 'Truck students ready for their road test',
        detail: '25 practical classes done, no exam booked',
        items: ready,
      },
      {
        key: 'barcodes',
        count: remaining ?? 0,
        title: 'SAAQ barcodes left',
        detail: remaining == null
          ? 'Certificate settings are not saved yet'
          : monthsLeft == null
            ? 'No attestations issued in the last 60 days'
            : `About ${monthsLeft} months at the current pace (~${Math.round(monthlyPace)} a month)`,
        warning: barcodeLow,
        items: [{
          id: 'barcodes',
          name: remaining == null ? 'Not set' : `${remaining} left`,
          detail: settings
            ? `Next number ${settings.nextAttestationNumber}, last number ${settings.attestationNumberEnd}`
            : 'Open certificate settings to set the range',
          href: '/certificate/settings',
        }],
      },
      {
        key: 'messages',
        count: failed.length,
        title: 'Failed messages in the last 30 days',
        detail: [...failedByType.entries()].map(([type, count]) => `${count} ${type}`).join(' · ') || 'None',
        items: failed.map(row => ({
          id: row.id,
          name: row.toName || row.to,
          detail: `${row.type} · ${row.createdAt.toISOString().slice(0, 10)}${row.error ? ` · ${row.error}` : ''}`,
          href: '/inbox',
        })),
      },
    ],
    week: {
      label: formatDayRange(week.start, week.end),
      ...weekCounts,
    },
    rosterAvailable: data.rosterAvailable,
  }
}

function countActive(
  people: DashboardPerson[],
  data: Awaited<ReturnType<typeof shared>>,
  asOf: string,
): number {
  let count = 0
  for (const person of people) {
    const truck = data.truckByPhone.get(person.phone)
    const car = data.car.get(person.phone)
    const finished = (person.externalStudentId != null && data.finishedIds.has(person.externalStudentId)) || car?.full || truck?.status === 'done'
    if (finished) continue
    const last = latestDay([
      truck?.signedClassStarts.at(-1)?.slice(0, 10) || null,
      car?.lastActivity || null,
      person.createdOn,
    ])
    const upcoming = Boolean(
      (truck?.nextBookingAt && truck.nextBookingAt.slice(0, 10) >= asOf)
      || (car?.nextBooked && car.nextBooked >= asOf),
    )
    if (upcoming || (last && daysBetween(last, asOf) <= 60)) count += 1
  }
  return count
}

function latestDay(values: Array<string | null>): string | null {
  return values.filter((value): value is string => !!value).sort().at(-1) || null
}

export async function buildMoney(range: DateRange, program: ProgramFilter) {
  const signals = await loadProgramSignals()
  const months = await buildMoneyMonths({ start: range.start, end: range.end, program, signals })
  const totals = sumMoney(months)
  const uploads = await prisma.statementUpload.count()
  return {
    range,
    program,
    months,
    totals,
    expensesFromStatements: uploads > 0,
    note: program === 'all'
      ? 'Revenue is paid invoices by invoice date, including GST/QST. Expenses exclude Clover deposits and transfers.'
      : 'Revenue is filtered to this program. Expenses and profit stay school-wide, because bank statements are not split by class.',
  }
}

export async function buildStudents(range: DateRange, program: ProgramFilter, now = new Date()) {
  const today = torontoToday(now)
  const data = await shared(range, program)
  const visible = data.people.filter(person => programMatches(person.program, program === 'all' ? 'all' : program))
  const months = monthsBetween(range.start, range.end)
  const monthly = months.map(month => ({ month, label: monthLabel(month), class1: 0, class5: 0, unknown: 0 }))
  const byMonth = new Map(monthly.map(row => [row.month, row]))

  const enrolled = visible.filter(person => person.createdOn && inRange(person.createdOn, range.start, range.end))
  for (const person of enrolled) {
    const row = byMonth.get(monthKey(person.createdOn!))
    if (!row) continue
    if (person.program === 'class1') row.class1 += 1
    else if (person.program === 'class5') row.class5 += 1
    else row.unknown += 1
  }

  const truckPeople = data.people.filter(person => person.program === 'class1' && person.createdOn && person.createdOn >= range.start)
  const carPeople = data.people.filter(person => person.program === 'class5' && person.createdOn && person.createdOn >= range.start)

  const truckStages = { registered: 0, theory: 0, practical: 0, road: 0, finished: 0 }
  let practicalDone = 0
  let practicalCount = 0
  for (const person of truckPeople) {
    const truck = data.truckByPhone.get(person.phone)
    const theory = theoryCountForTruck(person, data.events, today)
    const finished = person.externalStudentId != null && data.finishedIds.has(person.externalStudentId)
    const stage = truckStage(truck, theory.done, finished)
    truckStages[stage] += 1
    if (stage === 'practical' && truck) {
      practicalDone += truck.done
      practicalCount += 1
    }
  }

  const carStages = { registered: 0, theory: 0, phase1: 0, incar: 0, full: 0 }
  let sessionsDone = 0
  let sessionCount = 0
  for (const person of carPeople) {
    const progress = data.car.get(person.phone)
    const stage = carStage(progress)
    carStages[stage] += 1
    if (stage === 'incar' && progress) {
      sessionsDone += progress.sessions.size
      sessionCount += 1
    }
  }

  const sinceYear = recentSince(today)
  const stuckAll = visible.flatMap(person => {
    if (!enrolledInLastYear(person, data.signals.registrations, sinceYear)) return []
    const truck = data.truckByPhone.get(person.phone)
    const car = data.car.get(person.phone)
    const theory = person.program === 'class1' ? theoryCountForTruck(person, data.events, today) : null
    const finished = (person.externalStudentId != null && data.finishedIds.has(person.externalStudentId)) || car?.full || truck?.status === 'done'
    if (finished) return []
    const booked = Boolean(truck?.nextBookingAt || car?.nextBooked || theory?.next)
    if (booked) return []
    const last = latestDay([
      truck?.signedClassStarts.at(-1)?.slice(0, 10) || null,
      theory?.last || null,
      car?.lastActivity || null,
      person.createdOn,
    ])
    if (!last) return []
    const inactive = daysBetween(last, today)
    if (inactive < 14) return []
    const stage = person.program === 'class1'
      ? truckStageLabel(truckStage(truck, theory?.done || 0, false), truck?.done || 0, theory?.done || 0)
      : carStageLabel(carStage(car), car?.sessions.size || 0)
    return [{
      id: person.key,
      name: person.name,
      program: person.program,
      stage,
      inactiveDays: inactive,
      reason: truck?.stuck ? 'No class booked' : `No class or activity since ${last}`,
      href: person.profileHref || truck?.profileHref || null,
      createdOn: person.createdOn,
    }]
  }).sort((a, b) => a.inactiveDays - b.inactiveDays || (b.createdOn || '').localeCompare(a.createdOn || ''))

  const thisMonth = currentMonthRange(now)
  return {
    range,
    program,
    rosterAvailable: data.rosterAvailable,
    totals: {
      all: enrolled.length,
      class5: enrolled.filter(person => person.program === 'class5').length,
      class1: enrolled.filter(person => person.program === 'class1').length,
      unknown: enrolled.filter(person => person.program === 'unknown').length,
      thisMonth: enrolled.filter(person => person.createdOn && inRange(person.createdOn, thisMonth.start, thisMonth.end)).length,
      class5ThisMonth: enrolled.filter(person => person.program === 'class5' && person.createdOn && inRange(person.createdOn, thisMonth.start, thisMonth.end)).length,
      class1ThisMonth: enrolled.filter(person => person.program === 'class1' && person.createdOn && inRange(person.createdOn, thisMonth.start, thisMonth.end)).length,
    },
    monthly,
    truck: {
      enrolled: truckPeople.length,
      stages: truckStages,
      avgPractical: practicalCount ? Math.round((practicalDone / practicalCount) * 10) / 10 : 0,
    },
    car: {
      enrolled: carPeople.length,
      stages: carStages,
      avgSessions: sessionCount ? Math.round((sessionsDone / sessionCount) * 10) / 10 : 0,
      approximate: true,
    },
    stuck: stuckAll.map(row => ({
      id: row.id,
      name: row.name,
      program: row.program,
      stage: row.stage,
      inactiveDays: row.inactiveDays,
      reason: row.reason,
      href: row.href,
    })),
    stuckTotal: stuckAll.length,
  }
}

function truckStageLabel(stage: ReturnType<typeof truckStage>, practical: number, theory: number): string {
  if (stage === 'practical') return `Practical · ${practical} / 25`
  if (stage === 'theory') return `Theory · ${theory} / 15`
  if (stage === 'road') return 'Road test'
  if (stage === 'finished') return 'Finished'
  return 'Registered'
}

function carStageLabel(stage: ReturnType<typeof carStage>, sessions: number): string {
  if (stage === 'incar') return `In-car · ${sessions} / 15`
  if (stage === 'phase1') return 'Phase 1 certificate'
  if (stage === 'theory') return 'Theory'
  if (stage === 'full') return 'Full certificate'
  return 'Registered'
}

export { isTruckRoadExam, isCarRoadTest }
