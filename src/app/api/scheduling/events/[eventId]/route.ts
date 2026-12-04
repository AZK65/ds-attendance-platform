import { NextRequest, NextResponse } from 'next/server'
import {
  cancelInCarReminderFor,
  extractPhone,
  scheduleReminderFromEvent,
} from '@/lib/in-car-reminders'
import {
  cancelGroupTheoryReminders,
  isGroupTheoryEvent,
  notifyGroupTheoryScheduleChange,
  resolveTheoryGroup,
  syncGroupTheoryReminder,
  type GroupTheoryEvent,
} from '@/lib/group-theory-schedule'
import { enforceCarClassGap } from '@/lib/car-class-gap-enforce'
import { prisma } from '@/lib/db'
import { teamupSnapshotSubcalendar } from '@/lib/teamup-snapshot'

const BASE_URL = 'https://api.teamup.com'

// Fetch a Teamup event by id so we know what the *previous* start
// date/phone were — needed to cancel the old reminder when an admin
// reschedules a class via the app's edit dialog.
async function fetchTeamupEvent(eventId: string): Promise<{
  id?: string
  title?: string
  start_dt?: string
  end_dt?: string
  notes?: string
  subcalendar_ids?: number[]
} | null> {
  try {
    const apiKey = process.env.TEAMUP_API_KEY || ''
    const calendarKey = process.env.TEAMUP_CALENDAR_KEY || ''
    const res = await fetch(`${BASE_URL}/${calendarKey}/events/${eventId}`, {
      headers: { 'Teamup-Token': apiKey },
    })
    if (!res.ok) return null
    const data = await res.json()
    return data.event || null
  } catch { return null }
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ eventId: string }> }
) {
  try {
    const apiKey = process.env.TEAMUP_API_KEY || ''
    const calendarKey = process.env.TEAMUP_CALENDAR_KEY || ''
    const { eventId } = await params
    const body = await request.json()
    const { title, startDate, endDate, subcalendarIds, notes } = body

    // Grab the pre-update event so we can cancel any stale reminder
    // keyed to its old date if the admin moved the class to a new day.
    const previous = await fetchTeamupEvent(eventId)

    const gap = await enforceCarClassGap({
      title,
      notes,
      startDate,
      excludeEventId: eventId,
      previousStartDate: previous?.start_dt,
      previousTitle: previous?.title,
      previousNotes: previous?.notes,
    })
    if (!gap.ok) {
      return NextResponse.json(
        { error: gap.error, earliestDate: gap.earliestDate, suggestion: gap.suggestion },
        { status: gap.status },
      )
    }

    const res = await fetch(`${BASE_URL}/${calendarKey}/events/${eventId}`, {
      method: 'PUT',
      headers: {
        'Teamup-Token': apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        id: eventId,
        title,
        start_dt: startDate,
        end_dt: endDate,
        subcalendar_ids: subcalendarIds,
        notes: notes || '',
      }),
    })

    if (!res.ok) {
      const text = await res.text()
      return NextResponse.json(
        { error: `Teamup API error: ${res.status} ${text}` },
        { status: res.status }
      )
    }

    const data = await res.json()

    // Group theory and individual road classes use different reminder
    // destinations. Keep both synchronized immediately for in-app edits;
    // the Teamup poller covers edits made directly inside Teamup.
    try {
      const updatedEvent = (data.event || {
        id: eventId,
        title,
        start_dt: startDate,
        end_dt: endDate,
        subcalendar_ids: subcalendarIds,
        notes: notes || '',
      }) as GroupTheoryEvent
      if (isGroupTheoryEvent(updatedEvent)) {
        await syncGroupTheoryReminder(updatedEvent, previous?.start_dt || null)
        const timeChanged = previous?.start_dt !== startDate || previous?.end_dt !== endDate
        if (timeChanged) await notifyGroupTheoryScheduleChange(updatedEvent)
        await prisma.teamupEventSnapshot.upsert({
          where: { eventId: String(eventId) },
          update: {
            title: updatedEvent.title,
            startDt: updatedEvent.start_dt,
            endDt: updatedEvent.end_dt,
            notes: updatedEvent.notes || '',
            lastSeen: new Date(),
            ...teamupSnapshotSubcalendar(updatedEvent.subcalendar_ids),
          },
          create: {
            eventId: String(eventId),
            title: updatedEvent.title,
            startDt: updatedEvent.start_dt,
            endDt: updatedEvent.end_dt,
            notes: updatedEvent.notes || '',
            ...teamupSnapshotSubcalendar(updatedEvent.subcalendar_ids),
          },
        })
      } else {
        if (previous) {
          const oldPhone = extractPhone(previous.notes)
          const oldDateISO = (previous.start_dt || '').split('T')[0]
          const newDateISO = (startDate || '').split('T')[0]
          if (oldPhone && oldDateISO && oldDateISO !== newDateISO) {
            await cancelInCarReminderFor({ phone: oldPhone, classDateISO: oldDateISO })
          }
        }
        await scheduleReminderFromEvent({
          startDateIso: startDate,
          endDateIso: endDate,
          notes,
          title,
          subcalendarId: Array.isArray(subcalendarIds) ? Number(subcalendarIds[0]) : undefined,
          teamupEventId: String(eventId),
        })
      }
    } catch (err) {
      console.error('[events PUT] reminder update failed (non-fatal):', err)
    }

    return NextResponse.json(data.event || data)
  } catch (error) {
    console.error('Failed to update event:', error)
    return NextResponse.json(
      { error: 'Failed to update event' },
      { status: 500 }
    )
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ eventId: string }> }
) {
  try {
    const apiKey = process.env.TEAMUP_API_KEY || ''
    const calendarKey = process.env.TEAMUP_CALENDAR_KEY || ''
    const { eventId } = await params

    // Look up the event first so we can cancel its reminder after the
    // Teamup delete succeeds. (poll-changes will eventually catch
    // direct-on-Teamup deletions; this covers the in-app delete path
    // immediately so we don't have to wait for the next poll tick.)
    const previous = await fetchTeamupEvent(eventId)

    const res = await fetch(`${BASE_URL}/${calendarKey}/events/${eventId}`, {
      method: 'DELETE',
      headers: {
        'Teamup-Token': apiKey,
      },
    })

    if (!res.ok) {
      const text = await res.text()
      return NextResponse.json(
        { error: `Teamup API error: ${res.status} ${text}` },
        { status: res.status }
      )
    }

    try {
      if (previous && isGroupTheoryEvent({ title: previous.title || '', notes: previous.notes || '' })) {
        const group = await resolveTheoryGroup({ title: previous.title || '', notes: previous.notes || '' })
        if (group) {
          await cancelGroupTheoryReminders({
            eventId: String(eventId),
            groupId: group.id,
            dates: [(previous.start_dt || '').split('T')[0]],
          })
        }
      } else if (previous) {
        const phone = extractPhone(previous.notes)
        const dateISO = (previous.start_dt || '').split('T')[0]
        if (phone && dateISO) {
          await cancelInCarReminderFor({ phone, classDateISO: dateISO })
        }
      }
    } catch (err) {
      console.error('[events DELETE] reminder cancel failed (non-fatal):', err)
    }

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('Failed to delete event:', error)
    return NextResponse.json(
      { error: 'Failed to delete event' },
      { status: 500 }
    )
  }
}
