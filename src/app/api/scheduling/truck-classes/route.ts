import { NextRequest, NextResponse } from 'next/server'
import { getNasarSubcalendarId } from '@/lib/teamup'
import { checkWhatsAppNumber, sendPrivateMessage, getWhatsAppState } from '@/lib/whatsapp/client'
import { normalizePhone, scheduledMemberPhonesJson } from '@/lib/phone-normalize'
import { prisma } from '@/lib/db'
import { planTruckReminder, truckTrainingScheduleReminderLine } from '@/lib/truck-reminders'
import { loadStudentCalendarHistory } from '@/lib/student-calendar-history'
import { numberTruckBatch, truckClassRange } from '@/lib/truck-class-numbering'

const BASE_URL = 'https://api.teamup.com'

// Simple in-memory lock to prevent concurrent class creation for the same student
const activeLocks = new Map<string, number>()

interface TruckClassInput {
  date: string       // "2026-02-20"
  startTime: string  // "09:00"
  endTime: string    // "10:00"
  isExam: boolean
  examLocation: string | null // "Laval" | "Joliette" | "Saint-Jérôme"
  examPart?: 'inspection' | 'practical' | 'both' | null
  classNumber: number | null  // Per-row class number (null for exams)
  classNumberEnd?: number | null
}

function formatTimeDisplay(time: string): string {
  const [h, m] = time.split(':').map(Number)
  const ampm = h >= 12 ? 'PM' : 'AM'
  const hour12 = h === 0 ? 12 : h > 12 ? h - 12 : h
  return `${hour12}:${m.toString().padStart(2, '0')} ${ampm}`
}

function formatDateDisplay(dateStr: string): string {
  const date = new Date(dateStr + 'T12:00:00')
  return date.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })
}

export async function POST(request: NextRequest) {
  let acquiredLock: string | null = null
  try {
    const body = await request.json()
    const { studentName, studentPhone, transmission, classes } = body as {
      studentName: string
      studentPhone: string
      transmission?: 'auto' | 'manual'
      subcalendarId?: number
      classes: TruckClassInput[]
    }

    const requestedSubcalendarId = Number(body.subcalendarId)

    if (!studentName || !studentPhone || !classes || classes.length === 0) {
      return NextResponse.json(
        { error: 'studentName, studentPhone, and classes are required' },
        { status: 400 }
      )
    }

    const phoneNormalization = normalizePhone(studentPhone)
    const normalizedPhone = phoneNormalization.digits || studentPhone

    // Prevent concurrent class creation for the same student (race condition guard)
    const lockKey = normalizedPhone.replace(/\D/g, '').slice(-10) || normalizedPhone
    const existingLock = activeLocks.get(lockKey)
    if (existingLock) {
      return NextResponse.json(
        { error: 'Class creation already in progress for this student. Please wait.' },
        { status: 429 }
      )
    }
    activeLocks.set(lockKey, Date.now())
    acquiredLock = lockKey

    const apiKey = process.env.TEAMUP_API_KEY || ''
    const calendarKey = process.env.TEAMUP_CALENDAR_KEY || ''
    if (!apiKey || !calendarKey) {
      return NextResponse.json(
        { error: 'Teamup not configured' },
        { status: 500 }
      )
    }

    // Use the teacher selected in the truck wizard. Older clients did not send
    // this field, so keep Nasar as a backwards-compatible fallback.
    const teacherSubcalendarId = Number.isFinite(requestedSubcalendarId) && requestedSubcalendarId > 0
      ? requestedSubcalendarId
      : await getNasarSubcalendarId()
    if (!teacherSubcalendarId) {
      return NextResponse.json(
        { error: 'Could not find the selected truck teacher calendar' },
        { status: 500 }
      )
    }

    // Re-read complete history without caching; never trust client/manual numbers.
    let normalizedClasses: TruckClassInput[]
    try {
        const history = await loadStudentCalendarHistory({ phone: normalizedPhone, studentName }, new Date(), {
        fresh: true, endDate: classes.map(c => c.date).sort().at(-1),
      })
      normalizedClasses = numberTruckBatch(history, classes).sort((a, b) => `${a.date}T${a.startTime}`.localeCompare(`${b.date}T${b.startTime}`))
    } catch (error) {
      return NextResponse.json({ error: error instanceof Error ? error.message : 'Unable to verify class numbering. Please retry.' }, { status: 503 })
    }

    if (body.previewOnly === true) return NextResponse.json({ classes: normalizedClasses })

    // Fetch existing events on the selected teacher's calendar to check for duplicates
    const dates = normalizedClasses.map(c => c.date).sort()
    const minDate = dates[0]
    const maxDate = dates[dates.length - 1]
    let existingEvents: { title: string; start_dt: string; end_dt: string; notes?: string }[] = []

    try {
      const eventsRes = await fetch(
        `${BASE_URL}/${calendarKey}/events?startDate=${minDate}&endDate=${maxDate}&subcalendarId[]=${teacherSubcalendarId}`,
        { headers: { 'Teamup-Token': apiKey } }
      )
      if (eventsRes.ok) {
        const eventsData = await eventsRes.json()
        existingEvents = eventsData.events || []
      } else throw new Error('Calendar availability could not be checked')
    } catch {
      return NextResponse.json({ error: 'Calendar availability could not be checked. No classes were created; please retry.' }, { status: 503 })
    }

    // Check for duplicates before creating.
    //
    // Two rules:
    //   A. The selected teacher cannot be double-booked at the same date+time.
    //      regardless of which student the existing event is for.
    //   B. Same student cannot already have a class at the same date+time.
    // Rule A subsumes rule B but we keep explicit detection to produce a clearer
    // error message when it's the same student.
    const duplicates: string[] = []
    for (const cls of normalizedClasses) {
      const dup = existingEvents.find(ev => {
        const evDate = ev.start_dt.split('T')[0]
        if (evDate !== cls.date) return false
        const evTime = ev.start_dt.slice(11, 16)
        return evTime === cls.startTime
      })
      if (dup) {
        const sameStudent = dup.title.toLowerCase().includes(studentName.toLowerCase()) ||
          (dup.notes || '').includes(normalizedPhone) || (dup.notes || '').includes(studentPhone)
        if (sameStudent) {
          duplicates.push(`${studentName} already has a class on ${formatDateDisplay(cls.date)} at ${formatTimeDisplay(cls.startTime)} (${dup.title})`)
        } else {
          duplicates.push(`The selected teacher already has a class on ${formatDateDisplay(cls.date)} at ${formatTimeDisplay(cls.startTime)} (${dup.title})`)
        }
      }
    }

    // Also check for duplicate time slots within the same request
    const timeSlots = new Set<string>()
    for (const cls of normalizedClasses) {
      const key = `${cls.date}-${cls.startTime}`
      if (timeSlots.has(key)) {
        duplicates.push(`Duplicate time slot: ${formatDateDisplay(cls.date)} at ${formatTimeDisplay(cls.startTime)}`)
      }
      timeSlots.add(key)
    }

    if (duplicates.length > 0) {
      return NextResponse.json(
        { error: 'Duplicate classes found', duplicates },
        { status: 409 }
      )
    }

    let eventsCreated = 0
    let remindersScheduled = 0
    let studentMessageSent = false
    let teacherMessageSent = false
    const errors: string[] = []
    const warnings: string[] = []
    if (phoneNormalization.flagged) {
      warnings.push(`${studentPhone} is not a 10-digit North American number, so it was left unchanged.`)
    }

    // Create each event on Teamup (class numbers come from each row)
    for (const cls of normalizedClasses) {
      const classNumber = cls.classNumber

      const transTag = transmission === 'auto' ? ' (Auto)' : ' (Manual)'
      const title = cls.isExam
        ? `Truck Exam${transTag} - ${studentName}${cls.examLocation ? ` - ${cls.examLocation}` : ''}`
        : `Truck Class ${truckClassRange(classNumber, cls.classNumberEnd)}${transTag} - ${studentName}`

      const transmissionLabel = transmission === 'auto' ? 'Automatic' : 'Manual'
      const noteLines = ['TruckClass: yes', `Student: ${studentName}`, `Phone: ${normalizedPhone}`, `Transmission: ${transmissionLabel}`]
      if (cls.isExam) {
        noteLines.push(`Exam: ${cls.examLocation || 'TBD'}`)
        const part = cls.examPart === 'inspection' || cls.examPart === 'practical' || cls.examPart === 'both' ? cls.examPart : 'both'
        noteLines.push(`ExamPart: ${part}`)
      } else {
        noteLines.push(`ClassNumber: ${classNumber ?? '?'}`)
        noteLines.push(`ClassNumberEnd: ${cls.classNumberEnd ?? classNumber ?? '?'}`)
      }

      try {
        const res = await fetch(`${BASE_URL}/${calendarKey}/events`, {
          method: 'POST',
          headers: {
            'Teamup-Token': apiKey,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            title,
            start_dt: `${cls.date}T${cls.startTime}:00`,
            end_dt: `${cls.date}T${cls.endTime}:00`,
            subcalendar_ids: [teacherSubcalendarId],
            notes: noteLines.join('\n'),
          }),
        })

        if (res.ok) {
          eventsCreated++
          const eventData = await res.json().catch(() => ({}))
          const createdEvent = eventData.event || eventData
          const teamupEventId = createdEvent?.id != null ? String(createdEvent.id) : null

          // Schedule the reminder only after Teamup confirms the event.
          // Practical classes and exams are both 24 hours before start.
          // A session booked inside that window is queued immediately.
          try {
            const plan = planTruckReminder({
              kind: cls.isExam ? 'exam' : 'class',
              date: cls.date,
              startTime: cls.startTime,
              endTime: cls.endTime,
              classNumber: truckClassRange(classNumber, cls.classNumberEnd),
              examLocation: cls.examLocation,
            })
            if (plan.scheduledAt) {
              await prisma.scheduledMessage.create({
                data: {
                  groupId: 'truck-classes',
                  teamupEventId,
                  message: plan.message,
                  scheduledAt: plan.scheduledAt,
                  memberPhones: scheduledMemberPhonesJson([normalizedPhone]),
                  classDateISO: plan.classDateISO,
                  classTime: plan.classTime,
                  status: 'pending',
                },
              })
              remindersScheduled++
            }
          } catch (err) {
            console.error('Failed to schedule reminder:', err)
          }
        } else {
          const text = await res.text()
          errors.push(`Event ${title}: ${text}`)
          break // Do not create later classes against an incomplete batch.
        }
      } catch (err) {
        errors.push(`Event ${title}: ${err instanceof Error ? err.message : 'Unknown error'}`)
        break
      }

      // Small delay between Teamup API calls to avoid rate limiting
      await new Promise(resolve => setTimeout(resolve, 300))
    }

    // Build and send summary WhatsApp message
    try {
      const state = getWhatsAppState()
      if (state.isConnected && eventsCreated > 0) {
        const regularClasses = normalizedClasses.slice(0, eventsCreated).filter(c => !c.isExam)
        const exams = normalizedClasses.slice(0, eventsCreated).filter(c => c.isExam)

        const cleanName = studentName.replace(/\s*#\d+$/, '').trim()
        let message = `Hi ${cleanName}! Here's your truck training schedule:\n\n`

        if (regularClasses.length > 0) {
          message += `📋 Classes:\n`
          for (const cls of regularClasses) {
            const dateStr = formatDateDisplay(cls.date)
            const startStr = formatTimeDisplay(cls.startTime)
            const endStr = formatTimeDisplay(cls.endTime)
            message += `${truckClassRange(cls.classNumber, cls.classNumberEnd)}. ${dateStr} — ${startStr} to ${endStr}\n`
          }
        }

        if (exams.length > 0) {
          message += `\n🎯 Exam:\n`
          for (const exam of exams) {
            const dateStr = formatDateDisplay(exam.date)
            const startStr = formatTimeDisplay(exam.startTime)
            const endStr = formatTimeDisplay(exam.endTime)
            message += `📍 ${exam.examLocation || 'TBD'} — ${dateStr} at ${startStr} to ${endStr}\n`
          }
        }

        message += truckTrainingScheduleReminderLine({
          classes: regularClasses.length,
          exams: exams.length,
        })

        const registration = await checkWhatsAppNumber(normalizedPhone)
        if (!registration.registered) {
          const warning = `${normalizedPhone} is not registered on WhatsApp. The schedule summary was not sent.`
          warnings.push(warning)
          errors.push(warning)
          await prisma.messageLog.create({
            data: {
              type: 'truck-summary',
              to: normalizedPhone,
              toName: studentName,
              message: message.slice(0, 500),
              status: 'failed',
              error: warning,
            },
          }).catch(() => {})
        } else {
          await sendPrivateMessage(normalizedPhone, message)
          studentMessageSent = true
          await prisma.messageLog.create({
            data: { type: 'truck-summary', to: normalizedPhone, toName: studentName, message: message.slice(0, 500), status: 'sent' },
          }).catch(() => {})
        }
      } else {
        errors.push('Student schedule message: WhatsApp is not connected')
      }
    } catch (err) {
      console.error('Failed to send summary message:', err)
      errors.push(`Summary message: ${err instanceof Error ? err.message : 'Failed to send'}`)

      // Log the failure
      await prisma.messageLog.create({
        data: { type: 'truck-summary', to: normalizedPhone, toName: studentName, message: 'Failed to send truck schedule', status: 'failed', error: err instanceof Error ? err.message : 'Unknown' },
      }).catch(() => {})
    }

    // Notify the selected teacher about the new truck classes
    try {
      const state2 = getWhatsAppState()
      if (state2.isConnected && eventsCreated > 0) {
        const teacherPhone = await prisma.teacherPhone.findUnique({
          where: { subcalendarId: teacherSubcalendarId },
        })
        if (teacherPhone?.phone) {
          let teacherMsg = `📅 New truck classes added for ${studentName}:\n\n`
          for (const cls of normalizedClasses.slice(0, eventsCreated)) {
            const dateStr = formatDateDisplay(cls.date)
            const timeStr = `${formatTimeDisplay(cls.startTime)} - ${formatTimeDisplay(cls.endTime)}`
            if (cls.isExam) {
              teacherMsg += `🎯 Exam: ${dateStr} ${timeStr}${cls.examLocation ? ` (${cls.examLocation})` : ''}\n`
            } else {
              teacherMsg += `${truckClassRange(cls.classNumber, cls.classNumberEnd)}. ${dateStr} ${timeStr}\n`
            }
          }
          await sendPrivateMessage(teacherPhone.phone, teacherMsg)
          teacherMessageSent = true

          // Log teacher notification
          await prisma.messageLog.create({
            data: { type: 'teacher-notify', to: teacherPhone.phone, toName: teacherPhone.name, message: teacherMsg.slice(0, 500), status: 'sent' },
          }).catch(() => {})
        } else {
          errors.push('Teacher notification: no WhatsApp number is configured for the selected teacher')
        }
      } else {
        errors.push('Teacher notification: WhatsApp is not connected')
      }
    } catch (err) {
      console.error('Failed to notify teacher about truck classes:', err)
      errors.push(`Teacher notification: ${err instanceof Error ? err.message : 'Failed to send'}`)
    }

    return NextResponse.json({
      success: eventsCreated === normalizedClasses.length,
      ...(eventsCreated < normalizedClasses.length ? { error: `Created ${eventsCreated} of ${normalizedClasses.length} bookings. Refresh the schedule before retrying the remaining dates.` } : {}),
      eventsCreated,
      remindersScheduled,
      totalClasses: normalizedClasses.length,
      classes: normalizedClasses,
      studentMessageSent,
      teacherMessageSent,
      warnings: warnings.length > 0 ? warnings : undefined,
      errors: errors.length > 0 ? errors : undefined,
    }, { status: eventsCreated === normalizedClasses.length ? 200 : 502 })
  } catch (error) {
    console.error('Failed to create truck classes:', error)
    return NextResponse.json(
      { error: 'Failed to create truck classes' },
      { status: 500 }
    )
  } finally {
    if (acquiredLock) activeLocks.delete(acquiredLock)
  }
}
