// What the agent can actually do.
//
// Three tiers, and the tier is the safety model:
//   read     — runs the moment the model asks. Never changes anything.
//   preview  — pure functions. Shows what a write WOULD do, touching nothing.
//   write    — has a confirm(); the run stops and a human has to click.
//
// Tier is decided here, from measured blast radius, not by the model. The
// model cannot promote a tool: if `confirm` exists, the gate is unconditional.

import { NextRequest } from 'next/server'
import { prisma } from '@/lib/db'
import { activeInvoiceWhere } from '@/lib/invoice-deleted'
import { findBestLocalStudent } from '@/lib/local-student-lookup'
import { loadStudentCalendarHistory } from '@/lib/student-calendar-history'
import { getPricing } from '@/lib/pricing'
import { remainingCarPhaseModules } from '@/lib/car-program'
import {
  buildTheorySessions,
  standardBreaksFor,
  CLASS1_THEORY_REQUIRED_NET_MINUTES,
  TEMPLATE_V2,
  type TheoryDay,
} from '@/lib/theory-hours'
import { listTheorySessions } from '@/lib/theory-progress'
import { checkWhatsAppNumber, getWhatsAppState, sendPrivateMessage, sendToRawChatId } from '@/lib/whatsapp/client'
import { lookupStudents, listAssistantGroups } from '@/lib/assistant/lookup'
import { countStudentsByDateRange, monthlyBreakdown } from '@/lib/external-db'
import { computeStudentProgress, TOTAL_MODULES, TOTAL_SORTIES } from '@/lib/student-progress'
import { certificateStudentMatches } from '@/lib/assistant/certificate-safety'
import { POST as saveStudent } from '@/app/api/students/route'
import { POST as nextCertificateNumber } from '@/app/api/certificate/next-number/route'
import { POST as regenerateCertificate } from '@/app/api/certificate/regenerate/route'
import { POST as createGroupRoute } from '@/app/api/groups/create/route'
import { POST as groupSetupRoute } from '@/app/api/groups/[groupId]/setup/route'
import { PUT as groupScheduleRoute } from '@/app/api/groups/[groupId]/schedule/route'
import { POST as groupMessageRoute } from '@/app/api/groups/[groupId]/message/route'
import { POST as groupMembersRoute } from '@/app/api/groups/[groupId]/members/route'
import type { AgentTool } from './run'
import {
  areaSummary,
  callPlatform,
  classifyRequest,
  describeOperation,
  guideForArea,
  searchCatalog,
  AREAS,
  type GatewayRequest,
  type HttpMethod,
} from './platform-api'
import { normalisePlan, TASK_STATUSES } from './plan'
import type { ConfirmRequest } from './types'

// ── plumbing ────────────────────────────────────────────────────

type GroupRouteHandler = (
  request: NextRequest,
  context: { params: Promise<{ groupId: string }> },
) => Promise<Response>
type SimpleHandler = (request: NextRequest) => Promise<Response>

/**
 * Calls a route handler in-process, the way src/lib/assistant/act.ts already
 * does. This deliberately bypasses middleware: the caller is already an
 * authenticated staff session, and going back out over HTTP would re-buffer
 * the body against middleware's 10 MB cap.
 */
async function callRoute(
  handler: SimpleHandler,
  url: string,
  body?: unknown,
): Promise<{ ok: boolean; status: number; data: Record<string, unknown> }> {
  const request = new NextRequest(url, {
    method: 'POST',
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  })
  const response = await handler(request)
  const data = (await response.json().catch(() => ({}))) as Record<string, unknown>
  return { ok: response.ok, status: response.status, data }
}

async function callGroupRoute(
  handler: GroupRouteHandler,
  url: string,
  params: { groupId: string },
  body: unknown,
  method: 'POST' | 'PUT' = 'POST',
): Promise<{ ok: boolean; status: number; data: Record<string, unknown> }> {
  const request = new NextRequest(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const response = await handler(request, { params: Promise.resolve(params) })
  const data = (await response.json().catch(() => ({}))) as Record<string, unknown>
  return { ok: response.ok, status: response.status, data }
}

function str(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value.trim() : fallback
}

function num(value: unknown): number | null {
  const parsed = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

function strList(value: unknown): string[] {
  return Array.isArray(value) ? value.map(entry => str(entry)).filter(Boolean) : []
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

/**
 * Turns an optional since/until pair into a half-open [start, end) range.
 * `until` is exclusive so "this month" does not silently drop today's rows.
 * Returns null when neither bound is usable, meaning "all time".
 */
function dateRange(
  since: unknown,
  until: unknown,
): { start: Date; end: Date; sinceLabel: string; untilLabel: string } | null {
  const from = str(since)
  const to = str(until)
  if (!ISO_DATE.test(from) && !ISO_DATE.test(to)) return null

  const start = ISO_DATE.test(from) ? new Date(`${from}T00:00:00`) : new Date(0)
  const end = ISO_DATE.test(to) ? new Date(`${to}T00:00:00`) : new Date(Date.now() + 86_400_000)
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) return null

  return {
    start,
    end,
    sinceLabel: start.toISOString().slice(0, 10),
    untilLabel: end.toISOString().slice(0, 10),
  }
}

function vehicle(value: unknown): 'car' | 'truck' {
  // Mirrors src/app/api/groups/create/route.ts — anything not 'truck' is car.
  return str(value).toLowerCase() === 'truck' ? 'truck' : 'car'
}

function failed(data: Record<string, unknown>, fallback: string): string {
  return typeof data.error === 'string' && data.error ? data.error : fallback
}

// ── read tools ──────────────────────────────────────────────────

const findStudents: AgentTool = {
  name: 'find_students',
  icon: 'search',
  summary: args => `Looked up "${str(args.query)}"`,
  schema: {
    type: 'function',
    function: {
      name: 'find_students',
      description:
        'Search for students by name, phone, email, permit or contract number. Searches the school MySQL roster, the app profiles and WhatsApp contacts at once and merges them. Always call this before any action that names a student, so you are working from a real record rather than a name the user typed.',
      parameters: {
        type: 'object',
        properties: { query: { type: 'string', description: 'Name, phone, email or permit number. At least 2 characters.' } },
        required: ['query'],
        additionalProperties: false,
      },
    },
  },
  run: async args => {
    const results = await lookupStudents(str(args.query))
    // Profile photos are base64 and would only burn tokens; the model gets the rest.
    return { count: results.length, students: results.map(student => ({ ...student, image: undefined })) }
  },
}

const listGroups: AgentTool = {
  name: 'list_groups',
  icon: 'users',
  summary: () => 'Listed the active groups',
  schema: {
    type: 'function',
    function: {
      name: 'list_groups',
      description:
        'List every active (non-archived) group with its id, name, vehicleType ("car" = Class 5 theory cohort, "truck" = Class 1) and participant count. Call this to resolve a group name the user mentions into a group id.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
  },
  run: async () => ({ groups: await listAssistantGroups() }),
}

const groupSchedule: AgentTool = {
  name: 'get_group_schedule',
  icon: 'calendar',
  summary: args => `Read the schedule for ${str(args.groupId)}`,
  schema: {
    type: 'function',
    function: {
      name: 'get_group_schedule',
      description:
        'Read the theory sessions already on the calendar for one group. Use this before changing or adding classes so you can tell the user what exists today.',
      parameters: {
        type: 'object',
        properties: { groupId: { type: 'string', description: 'Group id from list_groups.' } },
        required: ['groupId'],
        additionalProperties: false,
      },
    },
  },
  run: async args => {
    const groupId = str(args.groupId)
    const group = await prisma.group.findUnique({
      where: { id: groupId },
      select: { id: true, name: true, vehicleType: true, moduleNumber: true, participantCount: true },
    })
    if (!group) throw new Error(`No group with id ${groupId}`)
    const sessions = await listTheorySessions(groupId).catch(() => [])
    return { group, sessions }
  },
}

const studentDetail: AgentTool = {
  name: 'get_student_detail',
  icon: 'user',
  summary: args => `Pulled the file for ${str(args.name)}`,
  schema: {
    type: 'function',
    function: {
      name: 'get_student_detail',
      description:
        'For one named student: where they stand in the program (theory modules done of 12, road classes done / booked / not yet booked of 15), their saved app profile, their active invoices and their next calendar events. This is the tool for "how many classes does X have left". Use after find_students has given you an exact name and phone.',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Exact full name as returned by find_students.' },
          phone: { type: 'string', description: 'Phone as returned by find_students.' },
        },
        required: ['name'],
        additionalProperties: false,
      },
    },
  },
  run: async args => {
    const name = str(args.name)
    const phone = str(args.phone)
    const digits = phone.replace(/\D/g, '')
    const [local, invoices, classes] = await Promise.all([
      findBestLocalStudent({ phone, name }).catch(() => null),
      prisma.invoice.findMany({
        where: {
          ...activeInvoiceWhere,
          OR: [
            { studentName: { contains: name } },
            ...(digits.length >= 7 ? [{ studentPhone: { contains: digits.slice(-10) } }] : []),
          ],
        },
        orderBy: { createdAt: 'desc' },
        take: 10,
        select: { invoiceNumber: true, total: true, paymentStatus: true, paidAt: true, invoiceDate: true, remainingBalance: true },
      }),
      loadStudentCalendarHistory({ studentName: name, phone }).catch(() => []),
    ])

    // Same implementation the student booking portal uses, so staff and
    // students are never told two different numbers. Looks 180 days ahead so
    // classes that are booked but not yet taken count as "booked".
    const progressRow: Record<string, unknown> & { name: string } = local
      ? (local as unknown as Record<string, unknown> & { name: string })
      : { name }
    const progress = await computeStudentProgress(progressRow, (local?.phone || phone).replace(/\D/g, ''), {
      lookaheadDays: 180,
    }).catch(() => null)

    const today = new Date().toISOString().slice(0, 10)
    const theoryDone = progress?.theoryCompleted ?? []
    return {
      program: progress
        ? {
            explanation:
              'Class 5 is 12 theory modules plus 15 in-car road classes. On the calendar a road class is called "Session N". Classes left = theory remaining + road classes not yet completed.',
            theory: {
              total: TOTAL_MODULES,
              completed: theoryDone,
              remaining: Array.from({ length: TOTAL_MODULES }, (_, i) => i + 1).filter(n => !theoryDone.includes(n)),
            },
            roadClasses: {
              total: TOTAL_SORTIES,
              completed: progress.completed,
              bookedNotYetTaken: progress.scheduled.map(n => ({ number: n, when: progress.sortieUpcomingDates[n] ?? null })),
              notYetBooked: progress.remaining,
            },
            caveat: local
              ? 'Completion is the union of the saved profile and the calendar; reaching road class N counts every lower one as done.'
              : 'No saved profile matched, so this is from the calendar alone and theory may be under-counted.',
          }
        : { unavailable: 'Progress could not be computed.' },
      profile: local
        ? { id: local.id, name: local.name, phone: local.phone, email: local.email, licenceNumber: local.licenceNumber }
        : null,
      invoices,
      nextCalendarEvents: classes
        .filter(event => event.start_dt.slice(0, 10) >= today)
        .slice(0, 5)
        .map(event => ({ title: event.title, start: event.start_dt })),
    }
  },
}

const businessSummary: AgentTool = {
  name: 'get_business_summary',
  icon: 'chart',
  summary: args => `Pulled ${strList(args.domains).join(', ') || 'business'} figures`,
  schema: {
    type: 'function',
    function: {
      name: 'get_business_summary',
      description:
        'Aggregate business figures. Ask only for the domains you need — each one is a separate database read. Amounts are CAD. Deleted invoices are always excluded. Pass since/until to limit the invoice figures to a period; without them the invoice numbers are all-time, so say so rather than calling them recent.',
      parameters: {
        type: 'object',
        properties: {
          domains: {
            type: 'array',
            description: 'Which figures to pull.',
            items: { type: 'string', enum: ['invoices', 'groups', 'certificates', 'attendance', 'messages', 'pricing'] },
          },
          since: { type: 'string', description: 'Inclusive start date, YYYY-MM-DD. Applies to the invoice figures only.' },
          until: { type: 'string', description: 'Exclusive end date, YYYY-MM-DD. Applies to the invoice figures only.' },
        },
        required: ['domains'],
        additionalProperties: false,
      },
    },
  },
  run: async args => {
    const domains = new Set(strList(args.domains))
    const out: Record<string, unknown> = {}
    const period = dateRange(args.since, args.until)

    if (domains.has('invoices')) {
      const where = {
        ...activeInvoiceWhere,
        ...(period ? { createdAt: { gte: period.start, lt: period.end } } : {}),
      }
      // Grouped rather than two hard-coded counts: paymentStatus is also
      // 'refunded', and counting only paid + unpaid silently drops those and
      // makes "nothing outstanding" look true when it is just unmeasured.
      const [byStatus, overall] = await Promise.all([
        prisma.invoice.groupBy({ by: ['paymentStatus'], where, _count: true, _sum: { total: true } }),
        prisma.invoice.aggregate({ where, _count: true, _sum: { total: true } }),
      ])
      const statuses = Object.fromEntries(
        byStatus.map(row => [
          row.paymentStatus,
          { count: row._count, totalCad: row._sum.total ?? 0 },
        ]),
      )
      out.invoices = {
        period: period ? { since: period.sinceLabel, until: period.untilLabel } : 'all time',
        total: overall._count,
        totalValueCad: overall._sum.total ?? 0,
        byStatus: statuses,
        collectedCad: statuses.paid?.totalCad ?? 0,
        outstandingCad: statuses.unpaid?.totalCad ?? 0,
        refundedCad: statuses.refunded?.totalCad ?? 0,
      }
    }

    if (domains.has('groups')) {
      const groups = await listAssistantGroups()
      out.groups = {
        active: groups.length,
        car: groups.filter(group => group.vehicleType === 'car').length,
        truck: groups.filter(group => group.vehicleType === 'truck').length,
        archived: await prisma.group.count({ where: { archivedAt: { not: null } } }),
      }
    }

    if (domains.has('certificates')) {
      const [total, byType, settings] = await Promise.all([
        prisma.certificate.count(),
        prisma.certificate.groupBy({ by: ['certificateType'], _count: true }),
        prisma.certificateSettings.findUnique({ where: { id: 'default' } }),
      ])
      out.certificates = {
        total,
        byType,
        numbersRemaining: settings ? settings.attestationNumberEnd - settings.nextAttestationNumber : null,
        nextAttestationNumber: settings?.nextAttestationNumber ?? null,
      }
    }

    if (domains.has('attendance')) {
      const [records, present, absent] = await Promise.all([
        prisma.attendanceRecord.count(),
        prisma.attendanceRecord.count({ where: { status: 'present' } }),
        prisma.attendanceRecord.count({ where: { status: 'absent' } }),
      ])
      out.attendance = { records, present, absent }
    }

    if (domains.has('messages')) {
      const [sent, failedCount] = await Promise.all([
        prisma.messageLog.count({ where: { status: 'sent' } }),
        prisma.messageLog.count({ where: { status: 'failed' } }),
      ])
      out.messages = { sent, failed: failedCount }
    }

    if (domains.has('pricing')) {
      out.pricing = await getPricing().catch(() => null)
    }

    return out
  },
}

const registrations: AgentTool = {
  name: 'get_registrations',
  icon: 'user',
  summary: args => {
    const period = dateRange(args.since, args.until)
    return period ? `Counted registrations ${period.sinceLabel} to ${period.untilLabel}` : 'Counted registrations'
  },
  schema: {
    type: 'function',
    function: {
      name: 'get_registrations',
      description:
        'How many students registered in a period. Covers two different things, so read both before answering: the school roster (a student record created in the school database — this is what "registrations" normally means) and the online sign-up funnel from the public form, which has people who started but never finished. Always pass a date range; work the dates out yourself from the current Montreal date in your instructions, and say which range you used.',
      parameters: {
        type: 'object',
        properties: {
          since: { type: 'string', description: 'Inclusive start date, YYYY-MM-DD.' },
          until: { type: 'string', description: 'Exclusive end date, YYYY-MM-DD. Use tomorrow to include today.' },
          monthly: { type: 'boolean', description: 'Also break the roster count down by month. Use for trends over several months.' },
        },
        required: ['since', 'until'],
        additionalProperties: false,
      },
    },
  },
  run: async args => {
    const period = dateRange(args.since, args.until)
    if (!period) throw new Error('Give a valid since and until as YYYY-MM-DD, with until after since.')
    const since = period.sinceLabel
    const until = period.untilLabel

    // The school roster lives in MySQL behind an SSH tunnel in dev, so it can
    // be unreachable while the rest of the app is fine. Degrade to a stated
    // null rather than failing the whole answer.
    const roster = await countStudentsByDateRange(since, until)
      .then(rows => {
        const row = rows[0] as { total?: number; earliest?: unknown; latest?: unknown } | undefined
        return {
          count: Number(row?.total ?? 0),
          earliest: row?.earliest ? String(row.earliest) : null,
          latest: row?.latest ? String(row.latest) : null,
        }
      })
      .catch(() => null)

    const months = args.monthly === true
      ? await monthlyBreakdown(since, until)
          .then(rows => rows.map(row => ({ month: String(row.month), count: Number(row.count) })))
          .catch(() => null)
      : undefined

    const funnel = await prisma.studentRegistration
      .groupBy({
        by: ['status'],
        where: { createdAt: { gte: period.start, lt: period.end } },
        _count: true,
      })
      .then(rows => Object.fromEntries(rows.map(row => [row.status, row._count])))
      .catch(() => null)

    return {
      period: { since, until },
      schoolRoster:
        roster === null
          ? { unavailable: 'The school database could not be reached, so the roster count is unknown.' }
          : roster,
      ...(months !== undefined ? { byMonth: months } : {}),
      onlineSignUps:
        funnel === null
          ? { unavailable: 'The sign-up table could not be read.' }
          : {
              byStatus: funnel,
              note: 'draft = started the public form and never finished. confirmed/submitted are completed sign-ups.',
            },
    }
  },
}

// ── preview tool (pure, no side effects) ────────────────────────

/**
 * Normalises a model-supplied weekly pattern into TheoryDay, filling in the
 * school's standard break times so the hour maths matches what the setup
 * route will actually schedule. Falls back to the current Class 1 template.
 */
function truckDays(value: unknown): TheoryDay[] {
  const fallback: TheoryDay[] = TEMPLATE_V2.days.map(day => ({
    day: day.day,
    start: day.start,
    end: day.end,
    breaks: day.breaks.map(entry => ({ ...entry })),
  }))
  if (!Array.isArray(value) || value.length === 0) return fallback

  const parsed = value
    .map(entry => entry as Record<string, unknown>)
    .filter(entry => entry && num(entry.day) !== null && str(entry.start) && str(entry.end))
    .map(entry => {
      const day = num(entry.day)!
      const start = str(entry.start)
      const end = str(entry.end)
      return { day, start, end, breaks: standardBreaksFor(day, start, end) }
    })
    .filter(day => day.day >= 0 && day.day <= 6)

  return parsed.length > 0 ? parsed : fallback
}

const previewSchedule: AgentTool = {
  name: 'preview_class_schedule',
  icon: 'calendar',
  summary: args => `Worked out the ${vehicle(args.vehicleType)} schedule from ${str(args.startDate)}`,
  schema: {
    type: 'function',
    function: {
      name: 'preview_class_schedule',
      description:
        'Work out exactly which class dates would be created, without creating anything. Always call this before schedule_group_classes and show the user the dates. For "truck" it lays out Class 1 theory sessions until the 75 required hours are met. For "car" it counts the weekly modules left in the phase.',
      parameters: {
        type: 'object',
        properties: {
          vehicleType: { type: 'string', enum: ['car', 'truck'], description: '"car" = Class 5, "truck" = Class 1.' },
          startDate: { type: 'string', description: 'First class date, YYYY-MM-DD.' },
          moduleNumber: { type: 'number', description: 'Car only: which module the group starts on, 1-12.' },
          weeks: { type: 'number', description: 'Car only: how many weekly classes. Defaults to the rest of the phase.' },
          days: {
            type: 'array',
            description: 'Truck only: override the weekly pattern. Defaults to Tue and Thu 17:30-21:30 plus Sat 08:30-17:30.',
            items: {
              type: 'object',
              properties: {
                day: { type: 'number', description: '0 = Sunday through 6 = Saturday.' },
                start: { type: 'string', description: 'HH:MM, 24h.' },
                end: { type: 'string', description: 'HH:MM, 24h.' },
              },
              required: ['day', 'start', 'end'],
            },
          },
        },
        required: ['vehicleType', 'startDate'],
        additionalProperties: false,
      },
    },
  },
  run: async args => {
    const startDate = str(args.startDate)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate)) throw new Error('startDate must be YYYY-MM-DD')

    if (vehicle(args.vehicleType) === 'truck') {
      const built = buildTheorySessions(startDate, truckDays(args.days), CLASS1_THEORY_REQUIRED_NET_MINUTES)
      return {
        vehicleType: 'truck',
        sessionCount: built.sessions.length,
        totalNetHours: Math.round((built.totalNetMinutes / 60) * 10) / 10,
        requiredHours: CLASS1_THEORY_REQUIRED_NET_MINUTES / 60,
        warning: built.warning ?? null,
        sessions: built.sessions.map(session => ({
          sessionNumber: session.sessionNumber,
          date: session.date,
          start: session.start,
          end: session.end,
          netMinutes: session.netMinutes,
        })),
      }
    }

    const moduleNumber = num(args.moduleNumber) ?? 1
    const weeks = num(args.weeks) ?? remainingCarPhaseModules(moduleNumber)
    const dates: { moduleNumber: number; date: string }[] = []
    const cursor = new Date(`${startDate}T12:00:00`)
    for (let index = 0; index < Math.max(1, Math.min(12, weeks)); index += 1) {
      const nextModule = moduleNumber + index
      if (nextModule > 12) break
      dates.push({ moduleNumber: nextModule, date: cursor.toISOString().slice(0, 10) })
      cursor.setDate(cursor.getDate() + 7)
    }
    return { vehicleType: 'car', startModule: moduleNumber, classCount: dates.length, classes: dates }
  },
}

const renderDashboard: AgentTool = {
  name: 'render_dashboard',
  icon: 'chart',
  isDashboard: true,
  summary: args => `Drew "${str(args.title, 'dashboard')}"`,
  schema: {
    type: 'function',
    function: {
      name: 'render_dashboard',
      description:
        'Draw figures as metric tiles and charts in the conversation. Use it whenever the answer is numbers the user will compare — revenue over months, paid against unpaid, students per group. Still write a short answer afterwards; the dashboard does not replace it.',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          metrics: {
            type: 'array',
            description: 'Headline numbers, at most 4.',
            items: {
              type: 'object',
              properties: {
                label: { type: 'string' },
                value: { type: 'string', description: 'Pre-formatted, e.g. "$12,480" or "37".' },
                detail: { type: 'string' },
              },
              required: ['label', 'value'],
            },
          },
          charts: {
            type: 'array',
            description: 'At most 2 charts.',
            items: {
              type: 'object',
              properties: {
                type: { type: 'string', enum: ['bar', 'line', 'pie'] },
                title: { type: 'string' },
                data: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: { name: { type: 'string' }, value: { type: 'number' } },
                    required: ['name', 'value'],
                  },
                },
              },
              required: ['type', 'title', 'data'],
            },
          },
        },
        additionalProperties: false,
      },
    },
  },
  run: async args => ({ rendered: true, title: str(args.title, 'dashboard'), metrics: (args.metrics as unknown[])?.length ?? 0 }),
}

// ── write tools ─────────────────────────────────────────────────

const createGroup: AgentTool = {
  name: 'create_group',
  icon: 'users',
  summary: args => `Created the ${vehicle(args.vehicleType)} group "${str(args.name)}"`,
  schema: {
    type: 'function',
    function: {
      name: 'create_group',
      description:
        'Create a new class group. This makes a REAL WhatsApp group and messages every participant an invite. There is no way to delete the WhatsApp group from this app afterwards. Confirm the name, the vehicle type and the full participant list with the user in writing before you call this.',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Group name as it will appear in WhatsApp.' },
          vehicleType: { type: 'string', enum: ['car', 'truck'], description: '"car" = Class 5 theory cohort, "truck" = Class 1. There is no Class 3 group type.' },
          participants: { type: 'array', description: 'Phone numbers, digits only with country code, e.g. 15141234567.', items: { type: 'string' } },
          participantNames: { type: 'array', description: 'Names in the same order as participants.', items: { type: 'string' } },
        },
        required: ['name', 'vehicleType'],
        additionalProperties: false,
      },
    },
  },
  confirm: async args => {
    const phones = strList(args.participants)
    const type = vehicle(args.vehicleType)
    const connected = getWhatsAppState().isConnected
    return {
      title: `Create the ${type === 'truck' ? 'Class 1 (truck)' : 'Class 5 (car)'} group "${str(args.name)}"`,
      preview: [
        `Creates a real WhatsApp group named "${str(args.name)}".`,
        phones.length > 0
          ? `Adds ${phones.length} ${phones.length === 1 ? 'person' : 'people'} to it.`
          : 'Adds no participants yet — you can add them afterwards.',
        'Saves the group, its contacts and its members in the platform.',
        'Anyone WhatsApp cannot add directly is sent a private invite link instead.',
      ],
      warnings: [
        'The WhatsApp group cannot be deleted from this app once it exists.',
        ...(phones.length > 0 ? ['Participants see the group and the invite message immediately.'] : []),
        ...(connected ? [] : ['WhatsApp is not connected right now, so this will fail.']),
      ],
      confirmLabel: 'Create the group',
    } satisfies Omit<ConfirmRequest, 'token'>
  },
  run: async args => {
    const result = await callRoute(createGroupRoute, 'http://local/api/groups/create', {
      name: str(args.name),
      vehicleType: vehicle(args.vehicleType),
      participants: strList(args.participants),
      participantNames: strList(args.participantNames),
    })
    if (!result.ok) throw new Error(failed(result.data, 'Could not create the group'))
    return result.data
  },
}

const scheduleClasses: AgentTool = {
  name: 'schedule_group_classes',
  icon: 'calendar',
  summary: args => `Scheduled classes for ${str(args.groupId)}`,
  schema: {
    type: 'function',
    function: {
      name: 'schedule_group_classes',
      description:
        'Put a group\'s theory classes on the Teamup calendar and queue their reminders. Call preview_class_schedule first and show the user the dates. By default this also posts the schedule to the WhatsApp group — pass announce:false to stay silent.',
      parameters: {
        type: 'object',
        properties: {
          groupId: { type: 'string', description: 'Group id from list_groups.' },
          vehicleType: { type: 'string', enum: ['car', 'truck'] },
          startDate: { type: 'string', description: 'First class, YYYY-MM-DD.' },
          classTime: { type: 'string', description: 'Car only. A range such as "5:00 PM to 7:00 PM".' },
          moduleNumber: { type: 'number', description: 'Car only, 1-12.' },
          weeks: { type: 'number', description: 'Car only. Defaults to the rest of the phase.' },
          days: {
            type: 'array',
            description: 'Truck only: weekly pattern. Defaults to the standard Class 1 week.',
            items: {
              type: 'object',
              properties: { day: { type: 'number' }, start: { type: 'string' }, end: { type: 'string' } },
              required: ['day', 'start', 'end'],
            },
          },
          announce: { type: 'boolean', description: 'Post the schedule to the WhatsApp group. Default true.' },
        },
        required: ['groupId', 'vehicleType', 'startDate'],
        additionalProperties: false,
      },
    },
  },
  confirm: async args => {
    const groupId = str(args.groupId)
    const type = vehicle(args.vehicleType)
    const announce = args.announce !== false
    const group = await prisma.group.findUnique({ where: { id: groupId }, select: { name: true } })

    let line = 'Creates the calendar events and their reminders.'
    try {
      if (type === 'truck') {
        const built = buildTheorySessions(str(args.startDate), truckDays(args.days), CLASS1_THEORY_REQUIRED_NET_MINUTES)
        const last = built.sessions[built.sessions.length - 1]
        line = `Creates ${built.sessions.length} Class 1 theory sessions, ${str(args.startDate)} through ${last?.date ?? '?'}.`
      } else {
        const moduleNumber = num(args.moduleNumber) ?? 1
        const weeks = num(args.weeks) ?? remainingCarPhaseModules(moduleNumber)
        line = `Creates ${Math.max(1, Math.min(12, weeks))} weekly car classes from ${str(args.startDate)}, starting at module ${moduleNumber}.`
      }
    } catch {
      // Fall back to the generic line rather than blocking the confirm.
    }

    return {
      title: `Schedule classes for ${group?.name ?? groupId}`,
      preview: [
        line,
        'Each class gets a Teamup calendar event and a reminder message queued for the students.',
        announce
          ? 'Posts the schedule to the WhatsApp group now.'
          : 'Does not post anything to the WhatsApp group.',
      ],
      warnings: [
        'Calendar events are not removed automatically if this is wrong — they have to be deleted by hand.',
        ...(announce ? ['Students see the schedule message immediately.'] : []),
      ],
      confirmLabel: 'Schedule the classes',
    } satisfies Omit<ConfirmRequest, 'token'>
  },
  run: async args => {
    const groupId = str(args.groupId)
    const type = vehicle(args.vehicleType)
    const result = await callGroupRoute(
      groupSetupRoute,
      `http://local/api/groups/${encodeURIComponent(groupId)}/setup`,
      { groupId },
      {
        scheduleClass: true,
        vehicleType: type,
        classDateISO: str(args.startDate),
        classTime: str(args.classTime),
        moduleNumber: num(args.moduleNumber) ?? undefined,
        weeksToSchedule: num(args.weeks) ?? undefined,
        truckDays: type === 'truck' ? truckDays(args.days) : undefined,
        sendInitialNotification: args.announce !== false,
      },
    )
    if (!result.ok) throw new Error(failed(result.data, 'Could not schedule the classes'))
    return result.data
  },
}

const moveClass: AgentTool = {
  name: 'move_class',
  icon: 'calendar',
  summary: args => `Moved a class to ${str(args.date)} ${str(args.startTime)}`,
  schema: {
    type: 'function',
    function: {
      name: 'move_class',
      description:
        'Move one existing theory class to a new date or time. Get the eventId from get_group_schedule first. Car classes must fall between 07:00 and 20:00.',
      parameters: {
        type: 'object',
        properties: {
          groupId: { type: 'string' },
          eventId: { type: 'string', description: 'Teamup event id from get_group_schedule.' },
          date: { type: 'string', description: 'YYYY-MM-DD' },
          startTime: { type: 'string', description: 'HH:MM, 24h' },
          endTime: { type: 'string', description: 'HH:MM, 24h' },
          announce: { type: 'boolean', description: 'Post a schedule-change notice to the WhatsApp group. Default true.' },
        },
        required: ['groupId', 'eventId', 'date', 'startTime', 'endTime'],
        additionalProperties: false,
      },
    },
  },
  confirm: async args => {
    const group = await prisma.group.findUnique({ where: { id: str(args.groupId) }, select: { name: true } })
    const announce = args.announce !== false
    return {
      title: `Move a class for ${group?.name ?? str(args.groupId)}`,
      preview: [
        `Moves the class to ${str(args.date)}, ${str(args.startTime)}–${str(args.endTime)}.`,
        'Re-queues the reminder for the new time.',
        announce ? 'Posts a schedule-change notice to the WhatsApp group.' : 'Changes the time quietly, with no message to students.',
      ],
      warnings: announce ? ['Students are told about the change immediately.'] : [],
      confirmLabel: 'Move the class',
    } satisfies Omit<ConfirmRequest, 'token'>
  },
  run: async args => {
    const groupId = str(args.groupId)
    const result = await callGroupRoute(
      groupScheduleRoute,
      `http://local/api/groups/${encodeURIComponent(groupId)}/schedule`,
      { groupId },
      {
        eventId: str(args.eventId),
        date: str(args.date),
        startTime: str(args.startTime),
        endTime: str(args.endTime),
        notifyGroup: args.announce !== false,
      },
      'PUT',
    )
    if (!result.ok) throw new Error(failed(result.data, 'Could not move the class'))
    return result.data
  },
}

const messageGroup: AgentTool = {
  name: 'send_group_message',
  icon: 'message',
  summary: args => `Posted to ${str(args.groupId)}`,
  schema: {
    type: 'function',
    function: {
      name: 'send_group_message',
      description:
        'Post a message to a class WhatsApp group. Write the message in the language the group uses. It cannot be unsent.',
      parameters: {
        type: 'object',
        properties: {
          groupId: { type: 'string' },
          message: { type: 'string', description: 'The exact text to post.' },
        },
        required: ['groupId', 'message'],
        additionalProperties: false,
      },
    },
  },
  confirm: async args => {
    const group = await prisma.group.findUnique({
      where: { id: str(args.groupId) },
      select: { name: true, participantCount: true },
    })
    return {
      title: `Post to ${group?.name ?? str(args.groupId)}`,
      preview: [
        `Sends this to ${group?.participantCount ?? 'the'} group ${group?.participantCount === 1 ? 'member' : 'members'}:`,
        `"${str(args.message)}"`,
      ],
      warnings: ['A WhatsApp message cannot be unsent once it is delivered.'],
      confirmLabel: 'Send it',
    } satisfies Omit<ConfirmRequest, 'token'>
  },
  run: async args => {
    const groupId = str(args.groupId)
    const result = await callGroupRoute(
      groupMessageRoute,
      `http://local/api/groups/${encodeURIComponent(groupId)}/message`,
      { groupId },
      { message: str(args.message) },
    )
    if (!result.ok) throw new Error(failed(result.data, 'Could not send the message'))
    return result.data
  },
}

/** "5141234567" → "(514) 123-4567"; anything else is shown as typed. */
function prettyPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '')
  const local = digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits
  return local.length === 10 ? `(${local.slice(0, 3)}) ${local.slice(3, 6)}-${local.slice(6)}` : phone
}

const messagePerson: AgentTool = {
  name: 'send_whatsapp_message',
  icon: 'message',
  summary: args => `Messaged ${str(args.name) || prettyPhone(str(args.phone))} on WhatsApp`,
  schema: {
    type: 'function',
    function: {
      name: 'send_whatsapp_message',
      description:
        'Send a WhatsApp message to ONE person — a student, a parent, a lead, a teacher — from the school’s number. This is the tool for "message him", "text her", "tell Ahmed that…". Take the phone from a real record (find_students or a previous result), never from memory. It checks the number is on WhatsApp for you, so do not look anything else up first. For a whole class group use send_group_message instead. It cannot be unsent.',
      parameters: {
        type: 'object',
        properties: {
          phone: { type: 'string', description: 'The person’s phone number, as it appears on their record.' },
          name: { type: 'string', description: 'Who this is, for the approval card and the message log.' },
          message: { type: 'string', description: 'The exact text to send, in the language that person uses.' },
        },
        required: ['phone', 'message'],
        additionalProperties: false,
      },
    },
  },
  confirm: async args => {
    const phone = str(args.phone)
    const message = str(args.message)
    if (phone.replace(/\D/g, '').length < 10) throw new Error('That is not a full phone number. Find the person with find_students first.')
    if (!message) throw new Error('There is no message text to send.')
    if (!getWhatsAppState().isConnected) {
      throw new Error('WhatsApp is not connected right now, so nothing can be sent. Staff reconnect it on the WhatsApp page.')
    }

    const warnings = ['A WhatsApp message cannot be unsent once it is delivered.']
    try {
      const check = await checkWhatsAppNumber(phone)
      if (!check.registered) throw new Error(`${prettyPhone(phone)} is not on WhatsApp, so this cannot be delivered.`)
    } catch (error) {
      if (error instanceof Error && error.message.includes('is not on WhatsApp')) throw error
      warnings.unshift('Could not confirm this number is on WhatsApp — the send may fail.')
    }

    const name = str(args.name)
    return {
      title: `Message ${name || prettyPhone(phone)} on WhatsApp`,
      preview: [`To: ${name ? `${name} · ` : ''}${prettyPhone(phone)}`, `"${message}"`],
      warnings,
      confirmLabel: 'Send it',
    } satisfies Omit<ConfirmRequest, 'token'>
  },
  run: async args => {
    const phone = str(args.phone)
    const message = str(args.message)

    // Resolve to WhatsApp's own id for the number, the way the inbox does:
    // a bare 10-digit number is not a valid chat id, and newer contacts are
    // addressed by a linked id rather than a phone at all.
    let jid = ''
    try {
      jid = (await checkWhatsAppNumber(phone)).jid || ''
    } catch {
      // Fall through to the plain-phone path below.
    }
    if (jid && !jid.endsWith('@c.us')) await sendToRawChatId(jid, message)
    else await sendPrivateMessage(jid ? jid.replace('@c.us', '') : phone, message)

    try {
      await prisma.messageLog.create({
        data: {
          type: 'inbox-dm',
          to: jid || phone,
          toName: str(args.name) || phone,
          message: message.substring(0, 200),
          status: 'sent',
        },
      })
    } catch {
      // Logging failure should not turn a delivered message into an error.
    }
    return { sent: true, to: str(args.name) || prettyPhone(phone) }
  },
}

const addMember: AgentTool = {
  name: 'add_group_member',
  icon: 'user',
  summary: args => `Added ${str(args.name) || str(args.phone)} to a group`,
  schema: {
    type: 'function',
    function: {
      name: 'add_group_member',
      description: 'Add one person to an existing class group. They are added to the real WhatsApp group, or sent an invite link if WhatsApp cannot add them directly.',
      parameters: {
        type: 'object',
        properties: {
          groupId: { type: 'string' },
          phone: { type: 'string', description: 'Digits only with country code.' },
          name: { type: 'string' },
        },
        required: ['groupId', 'phone'],
        additionalProperties: false,
      },
    },
  },
  confirm: async args => {
    const group = await prisma.group.findUnique({ where: { id: str(args.groupId) }, select: { name: true } })
    return {
      title: `Add ${str(args.name) || str(args.phone)} to ${group?.name ?? str(args.groupId)}`,
      preview: [
        `Adds ${str(args.phone)} to the WhatsApp group.`,
        'If WhatsApp refuses, sends them a private invite link instead.',
      ],
      warnings: ['The person is added to a group with other students, who will see them.'],
      confirmLabel: 'Add them',
    } satisfies Omit<ConfirmRequest, 'token'>
  },
  run: async args => {
    const groupId = str(args.groupId)
    const result = await callGroupRoute(
      groupMembersRoute,
      `http://local/api/groups/${encodeURIComponent(groupId)}/members`,
      { groupId },
      { phone: str(args.phone), name: str(args.name) },
    )
    if (!result.ok) throw new Error(failed(result.data, 'Could not add them to the group'))
    return result.data
  },
}

// Bulk certificates. There is no server-side batch endpoint on this platform,
// so this is the client-side loop from src/app/certificate/page.tsx moved to
// the server, with the per-student identity gate from act.ts kept intact.
//
// The number allocator consumes a contract + attestation pair with NO release
// path, so: pre-flight the remaining range, allocate per student immediately
// before persisting, and isolate failures per row.

type CertificateTarget = { name: string; phone: string }

function certificateTargets(value: unknown): CertificateTarget[] {
  if (!Array.isArray(value)) return []
  return value
    .map(entry => entry as Record<string, unknown>)
    .map(entry => ({ name: str(entry?.name), phone: str(entry?.phone) }))
    .filter(entry => entry.name.length > 1)
    .slice(0, 40)
}

async function resolveTargets(targets: CertificateTarget[]) {
  const resolved: { target: CertificateTarget; local: Awaited<ReturnType<typeof findBestLocalStudent>>; ok: boolean }[] = []
  for (const target of targets) {
    const local = await findBestLocalStudent({ phone: target.phone, name: target.name }).catch(() => null)
    const ok = Boolean(local && certificateStudentMatches({ name: target.name, phone: target.phone }, local))
    resolved.push({ target, local, ok })
  }
  return resolved
}

const createCertificates: AgentTool = {
  name: 'create_certificates',
  icon: 'award',
  summary: args => {
    const count = certificateTargets(args.students).length
    return `Issued ${count} ${count === 1 ? 'certificate' : 'certificates'}`
  },
  schema: {
    type: 'function',
    function: {
      name: 'create_certificates',
      description:
        'Issue SAAQ certificates for one or more students in one go. Each certificate permanently consumes the next contract and attestation number — those numbers can never be reused, even if the certificate is deleted afterwards. Use find_students first so every name and phone is exact. Maximum 40 students per call.',
      parameters: {
        type: 'object',
        properties: {
          students: {
            type: 'array',
            description: 'The students to certify, with the exact name and phone from find_students.',
            items: {
              type: 'object',
              properties: { name: { type: 'string' }, phone: { type: 'string' } },
              required: ['name', 'phone'],
            },
          },
          certificateType: {
            type: 'string',
            enum: ['phase1', 'full'],
            description: '"phase1" = learner stage, "full" = completed course (ticks the Réussi boxes).',
          },
        },
        required: ['students', 'certificateType'],
        additionalProperties: false,
      },
    },
  },
  confirm: async args => {
    const targets = certificateTargets(args.students)
    const type = str(args.certificateType) === 'phase1' ? 'phase1' : 'full'
    const resolved = await resolveTargets(targets)
    const eligible = resolved.filter(entry => entry.ok)
    const skipped = resolved.filter(entry => !entry.ok)
    const settings = await prisma.certificateSettings.findUnique({ where: { id: 'default' } })
    const remaining = settings ? settings.attestationNumberEnd - settings.nextAttestationNumber : null
    const firstNumber = settings?.nextAttestationNumber ?? null

    const preview = [
      `Issues ${eligible.length} ${type === 'phase1' ? 'Phase 1' : 'full'} ${eligible.length === 1 ? 'certificate' : 'certificates'}: ${
        eligible.map(entry => entry.target.name).join(', ') || 'none'
      }.`,
    ]
    if (firstNumber !== null && eligible.length > 0) {
      preview.push(`Uses attestation numbers ${firstNumber} to ${firstNumber + eligible.length - 1}.`)
    }
    preview.push('Saves each student record first, then builds the PDF.')
    if (skipped.length > 0) {
      preview.push(
        `Skips ${skipped.length}: ${skipped
          .map(entry => entry.target.name)
          .join(', ')} — no saved profile whose name and phone both match, so the certificate page is needed for them.`,
      )
    }

    const warnings = ['Each certificate permanently uses up a contract and attestation number. Deleting the certificate afterwards does not give the number back.']
    if (remaining !== null && eligible.length > remaining) {
      warnings.push(`Only ${remaining} numbers are left in the configured range — this run would stop partway through.`)
    }
    if (eligible.length === 0) {
      warnings.push('No student here can be matched safely, so nothing would be issued.')
    }

    return {
      title: `Issue ${eligible.length} ${eligible.length === 1 ? 'certificate' : 'certificates'}`,
      preview,
      warnings,
      confirmLabel: eligible.length > 0 ? `Issue ${eligible.length}` : 'Nothing to issue',
    } satisfies Omit<ConfirmRequest, 'token'>
  },
  run: async args => {
    const targets = certificateTargets(args.students)
    const type = str(args.certificateType) === 'phase1' ? 'phase1' : 'full'
    const resolved = await resolveTargets(targets)

    const issued: { name: string; contractNumber: string; attestationNumber: string; pdf: boolean }[] = []
    const skipped: { name: string; reason: string }[] = []

    for (const entry of resolved) {
      const { target, local, ok } = entry
      if (!ok || !local) {
        skipped.push({ name: target.name, reason: 'No saved profile with a matching name and phone' })
        continue
      }

      // Allocate immediately before persisting, one at a time. Allocating the
      // whole batch up front would burn every number if row 3 fails.
      const numbers = await callRoute(nextCertificateNumber, 'http://local/api/certificate/next-number')
      if (!numbers.ok) {
        skipped.push({ name: target.name, reason: failed(numbers.data, 'Could not get a certificate number') })
        // A number failure is usually an exhausted range: stop rather than
        // hammering the allocator once per remaining student.
        break
      }

      const profile: Record<string, unknown> = {
        name: local.name,
        phone: local.phone || target.phone || '',
        phoneAlt: local.phoneAlt || '',
        address: local.address || '',
        apartment: local.apartment || '',
        municipality: local.municipality || '',
        province: local.province || '',
        postalCode: local.postalCode || '',
        licenceNumber: local.licenceNumber || '',
        registrationDate: local.registrationDate || '',
        expiryDate: local.expiryDate || '',
        certificateType: type,
        contractNumber: String(numbers.data.contractNumber || ''),
        attestationNumber: String(numbers.data.attestationNumber || ''),
        localStudentId: local.id,
      }
      for (let index = 1; index <= 12; index += 1) {
        profile[`module${index}Date`] = (local as unknown as Record<string, string>)[`module${index}Date`] || ''
      }
      for (let index = 1; index <= 15; index += 1) {
        profile[`sortie${index}Date`] = (local as unknown as Record<string, string>)[`sortie${index}Date`] || ''
      }

      const saved = await callRoute(saveStudent, 'http://local/api/students', profile)
      if (!saved.ok) {
        skipped.push({ name: target.name, reason: failed(saved.data, 'Could not save the student record') })
        continue
      }

      const certificate = saved.data.certificate as { id?: string } | undefined
      const student = saved.data.student as { id?: string } | undefined
      let pdf = false
      if (certificate?.id && student?.id) {
        const rendered = await regenerateCertificate(
          new NextRequest('http://local/api/certificate/regenerate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ studentId: student.id, certificateId: certificate.id, certificateType: type }),
          }),
        ).catch(() => null)
        pdf = Boolean(rendered?.ok)
      }

      issued.push({
        name: local.name,
        contractNumber: String(numbers.data.contractNumber || ''),
        attestationNumber: String(numbers.data.attestationNumber || ''),
        pdf,
      })
    }

    return {
      issuedCount: issued.length,
      issued,
      skippedCount: skipped.length,
      skipped,
      note:
        issued.length > 0
          ? 'The records are saved. PDFs download from the Certificates page; any marked pdf:false still have a saved record and can be re-rendered there.'
          : 'Nothing was issued.',
    }
  },
}

// ── the whole platform ──────────────────────────────────────────
//
// Everything above is hand-built for the questions and actions that come up
// daily, with previews written for each. These three tools cover the rest:
// every other screen of the platform, through the same API the screens use.

const HTTP_METHODS: HttpMethod[] = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']

function gatewayRequest(args: Record<string, unknown>, fallbackMethod: HttpMethod): GatewayRequest {
  const method = (HTTP_METHODS as string[]).includes(str(args.method).toUpperCase())
    ? (str(args.method).toUpperCase() as HttpMethod)
    : fallbackMethod
  const object = (value: unknown) =>
    value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined
  return {
    method,
    path: str(args.path),
    query: object(args.query),
    body: args.body === undefined || args.body === null ? undefined : args.body,
    form: object(args.form),
  }
}

/** Arguments as a person would read them: one line each, long values cut. */
function describeFields(value: unknown): string[] {
  if (!value || typeof value !== 'object') return []
  return Object.entries(value as Record<string, unknown>)
    .slice(0, 14)
    .map(([key, entry]) => {
      const text = typeof entry === 'string' ? entry : JSON.stringify(entry)
      const shown =
        typeof entry === 'string' && /^\$attachment/.test(entry)
          ? 'the attached file'
          : (text ?? '').length > 160
            ? `${(text ?? '').slice(0, 160)}…`
            : text
      return `${key}: ${shown}`
    })
}

/** "/api/inbox/chats/abc@c.us/messages" → "Read inbox chats messages". A fallback label only. */
function plainPath(path: string): string {
  const words = path
    .replace(/^\/api\//, '')
    .split('/')
    .filter(part => /^[a-z][a-z-]*$/.test(part))
    .join(' ')
    .replace(/-/g, ' ')
  return words ? `Read ${words}` : 'Read from the platform'
}

const platformGuide: AgentTool = {
  name: 'platform_api_guide',
  icon: 'search',
  // The agent reading its own manual. Nothing a staff member needs to watch.
  quiet: true,
  summary: args =>
    str(args.search)
      ? `Searched the platform for "${str(args.search)}"`
      : str(args.area)
        ? `Looked up what the platform can do with ${str(args.area)}`
        : 'Listed the platform areas',
  schema: {
    type: 'function',
    function: {
      name: 'platform_api_guide',
      description:
        'The map of everything the platform can do beyond the purpose-built tools. Call with search (one or two plain words, e.g. "refund", "unpaid invoice", "pause bot") to get the dozen best-matching operations across every area — this is normally the only lookup you need. Call with an area to get every operation in that one area. Each operation comes with its method, path, what it does, the fields it reads, and whether it is "read" (use platform_read), "write" (use platform_action — a person approves it) or "blocked". Look an operation up before calling it rather than guessing a path, but look it up once: do not browse several areas or repeat a search with different wording when you already have the operation.',
      parameters: {
        type: 'object',
        properties: {
          area: { type: 'string', description: `One of: ${Object.keys(AREAS).join(', ')}.` },
          search: { type: 'string', description: 'One or two plain words for what you want to do, e.g. "refund", "signature", "send reminder".' },
        },
        additionalProperties: false,
      },
    },
  },
  run: async args => {
    const search = str(args.search)
    if (search) {
      const matches = searchCatalog(search)
      return matches.length > 0
        ? { search, count: matches.length, operations: matches }
        : { search, count: 0, operations: [], next: 'Nothing matched. Open the closest area instead.', areas: Object.keys(AREAS) }
    }
    const area = str(args.area)
    if (!area || !(area in AREAS)) {
      return {
        ...(area ? { unknownArea: area } : {}),
        areas: areaSummary(),
        next: 'Call again with one of these areas to see its operations.',
      }
    }
    return {
      area,
      about: AREAS[area],
      operations: guideForArea(area),
      pathParams: 'Replace [bracketed] segments with real ids, e.g. /api/invoice/[id] → /api/invoice/clx123.',
    }
  },
}

const platformRead: AgentTool = {
  name: 'platform_read',
  icon: 'search',
  // The model says what the read is for; staff see that, not a URL. The
  // request itself is still one click away inside the card.
  summary: args => str(args.purpose) || plainPath(gatewayRequest(args, 'GET').path),
  schema: {
    type: 'function',
    function: {
      name: 'platform_read',
      description:
        'Read anything on the platform: any operation platform_api_guide marks "read". Runs immediately and changes nothing. Use it for every screen the purpose-built tools do not cover — invoices lists, leads, inbox chats, registrations, kiosks, LMS, Zoom, settings, message logs, and so on. Also runs the read-only helpers that take a POST, such as OCR: to read an attached licence or attendance sheet, POST /api/ocr with body {"licenceImage": "$attachment:0"} (or attendanceImage / combinedImage). "$attachment:N" stands for the N-th file attached to the current message.',
      parameters: {
        type: 'object',
        properties: {
          purpose: {
            type: 'string',
            description:
              'What this read is for, in a few plain words in the staff member’s language, past tense, no paths or ids — e.g. "Read the unpaid invoices", "Checked the WhatsApp connection". Shown to them as the label of this step.',
          },
          path: { type: 'string', description: 'The route path with real ids filled in, e.g. /api/invoice/list.' },
          method: { type: 'string', enum: ['GET', 'POST'], description: 'GET unless the guide lists the read as a POST.' },
          query: { type: 'object', description: 'Query-string parameters.', additionalProperties: true },
          body: { type: 'object', description: 'JSON body, for read-only POSTs only.', additionalProperties: true },
        },
        required: ['purpose', 'path'],
        additionalProperties: false,
      },
    },
  },
  run: async (args, ctx) => {
    const request = gatewayRequest(args, 'GET')
    const verdict = classifyRequest(request.method, request.path)
    if (verdict.tier === 'blocked') throw new Error(verdict.reason || 'That cannot be called.')
    if (verdict.tier !== 'read') {
      throw new Error(`${request.method} ${request.path} changes something, so it needs approval. Call platform_action instead.`)
    }
    return callPlatform(request, ctx)
  },
}

const platformAction: AgentTool = {
  name: 'platform_action',
  icon: 'wrench',
  summary: args => {
    const request = gatewayRequest(args, 'POST')
    return str(args.purpose) || `${request.method} ${request.path}`
  },
  schema: {
    type: 'function',
    function: {
      name: 'platform_action',
      description:
        'Do anything on the platform that changes something: any operation platform_api_guide marks "write". The staff member is shown the exact request and must approve it before it runs. Prefer a purpose-built tool when one exists (create_group, schedule_group_classes, move_class, send_group_message, send_whatsapp_message, add_group_member, create_certificates) — their confirmation cards are clearer. Look the operation up in platform_api_guide first, fill in real ids from earlier reads, and send only fields the guide lists. Use "$attachment:N" as a value to send the N-th attached file (in body for routes that take a data URL, in form for file uploads).',
      parameters: {
        type: 'object',
        properties: {
          purpose: { type: 'string', description: 'One plain sentence, in the staff member’s language, saying what this does and to whom. Shown on the approval card.' },
          method: { type: 'string', enum: ['POST', 'PUT', 'PATCH', 'DELETE', 'GET'] },
          path: { type: 'string', description: 'The route path with real ids filled in.' },
          query: { type: 'object', additionalProperties: true },
          body: { type: 'object', description: 'JSON body.', additionalProperties: true },
          form: { type: 'object', description: 'Multipart form fields, for file-upload routes.', additionalProperties: true },
        },
        required: ['purpose', 'method', 'path'],
        additionalProperties: false,
      },
    },
  },
  confirm: async args => {
    const request = gatewayRequest(args, 'POST')
    const verdict = classifyRequest(request.method, request.path)
    if (verdict.tier === 'blocked') throw new Error(verdict.reason || 'That cannot be called.')
    if (verdict.tier === 'read') throw new Error('That only reads. Call platform_read instead — it needs no approval.')

    const entry = describeOperation(request.method, request.path)
    const fields = [...describeFields(request.body), ...describeFields(request.form), ...describeFields(request.query)]
    return {
      title: str(args.purpose) || `${request.method} ${request.path}`,
      preview: [
        `Request: ${request.method} ${request.path}`,
        ...(entry?.doc ? [`What this route does: ${entry.doc}`] : ['This route has no description on file — read the request carefully.']),
        ...(fields.length > 0 ? ['With:', ...fields] : ['With no further details.']),
      ],
      warnings: [
        ...verdict.warnings,
        'The title above is the assistant’s own summary. The request lines are what will actually run.',
      ],
      confirmLabel: request.method === 'DELETE' ? 'Delete' : 'Run it',
    } satisfies Omit<ConfirmRequest, 'token'>
  },
  run: async (args, ctx) => {
    const request = gatewayRequest(args, 'POST')
    // Classified again at run time: approval is for a write, never a way to
    // reach something blocked.
    const verdict = classifyRequest(request.method, request.path)
    if (verdict.tier === 'blocked') throw new Error(verdict.reason || 'That cannot be called.')
    return callPlatform(request, ctx)
  },
}

// ── the step-by-step card ───────────────────────────────────────

const showSteps: AgentTool = {
  name: 'show_steps',
  icon: 'list',
  quiet: true,
  isPlan: true,
  summary: args => `Updated the steps for "${str(args.title)}"`,
  schema: {
    type: 'function',
    function: {
      name: 'show_steps',
      description:
        'Show or update the step-by-step card for a job that takes several steps — setting up a new group, issuing certificates for a class, anything with two or more actions or several details to collect. Staff see one checklist that ticks off as the job moves. Call it at the start with the whole job laid out, and again every time a step finishes or the plan changes — always the full list, same title. Send it in the same turn as your next tool call rather than on its own. Not for a single action or a question.',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'The job in a few words, e.g. "New truck group". Keep it identical on every update.' },
          steps: {
            type: 'array',
            description: 'Three to six steps, in order, each a few plain words in the staff member’s language.',
            items: {
              type: 'object',
              properties: {
                label: { type: 'string', description: 'e.g. "Name and type", "Add the students", "Schedule the classes".' },
                status: { type: 'string', enum: TASK_STATUSES, description: '"active" for the one step in progress or waiting on the staff member; "done", "todo" or "skipped" for the rest.' },
                note: { type: 'string', description: 'Optional few words of detail once known, e.g. "Truck · 8 students", "Starts 6 January".' },
              },
              required: ['label', 'status'],
              additionalProperties: false,
            },
          },
        },
        required: ['title', 'steps'],
        additionalProperties: false,
      },
    },
  },
  run: async args => normalisePlan(args),
}

// ── registry ────────────────────────────────────────────────────

export const AGENT_TOOLS: Record<string, AgentTool> = Object.fromEntries(
  [
    findStudents,
    listGroups,
    groupSchedule,
    studentDetail,
    businessSummary,
    registrations,
    previewSchedule,
    renderDashboard,
    showSteps,
    createGroup,
    scheduleClasses,
    moveClass,
    messageGroup,
    messagePerson,
    addMember,
    createCertificates,
    platformGuide,
    platformRead,
    platformAction,
  ].map(tool => [tool.name, tool]),
)

export const WRITE_TOOL_NAMES = Object.values(AGENT_TOOLS)
  .filter(tool => Boolean(tool.confirm))
  .map(tool => tool.name)
