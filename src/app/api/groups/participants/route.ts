import { NextRequest, NextResponse } from 'next/server'
import { getWhatsAppState, getGroupsWithDetails, getGroupParticipants } from '@/lib/whatsapp/client'
import { prisma } from '@/lib/db'
import { syncGroupMembers } from '@/lib/group-sync'
import { getTruckPhones, last10 } from '@/lib/truck-students'

interface ParticipantWithGroup {
  id: string
  phone: string
  name: string | null
  pushName: string | null
  groupId: string
  groupName: string
  moduleNumber: number | null
  vehicleType: string
  lastMessageDate: string | null
}

// Truck-student detection lives in @/lib/truck-students so the pending-students
// picker on the groups page classifies people the same way this list does.

// Override a participant's vehicleType to "truck" when their phone is a known
// truck student, regardless of the group's tag.
function withTruck<T extends { phone: string; vehicleType: string }>(list: T[], truck: Set<string>): T[] {
  if (truck.size === 0) return list
  return list.map(p => (truck.has(last10(p.phone)) ? { ...p, vehicleType: 'truck' } : p))
}

// Pending invites across all groups (invited / saved, but not joined yet),
// shaped for the students page. Applies the same group filter as members.
async function pendingInvitesWithGroups(courseOnly: boolean) {
  const invites = await prisma.groupInvite.findMany({ where: { status: 'pending' } })
  if (invites.length === 0) return []

  const groupIds = [...new Set(invites.map(i => i.groupId))]
  const groups = await prisma.group.findMany({ where: { id: { in: groupIds } } })
  const groupById = new Map(groups.map(g => [g.id, g]))

  // Enrich names from the Contact table (ids exist with/without +1 prefix)
  const contactIds = invites.flatMap(i => {
    const ids = [`${i.phone}@c.us`]
    if (i.phone.length === 11 && i.phone.startsWith('1')) ids.push(`${i.phone.slice(1)}@c.us`)
    if (i.phone.length === 10) ids.push(`1${i.phone}@c.us`)
    return ids
  })
  const contacts = await prisma.contact.findMany({
    where: { id: { in: contactIds } },
    select: { id: true, name: true, pushName: true },
  })
  const nameByPhone = new Map<string, string>()
  for (const c of contacts) {
    const digits = c.id.replace('@c.us', '')
    const name = c.name || c.pushName
    if (name) {
      nameByPhone.set(digits, name)
      nameByPhone.set(digits.replace(/^1/, ''), name)
    }
  }

  return invites
    .filter(i => {
      const g = groupById.get(i.groupId)
      if (!g || !g.name || g.name === 'Status Broadcast') return false
      if (courseOnly && !g.moduleNumber && g.vehicleType !== 'truck') return false
      return true
    })
    .map(i => {
      const g = groupById.get(i.groupId)!
      return {
        phone: i.phone,
        name: i.name || nameByPhone.get(i.phone) || nameByPhone.get(i.phone.replace(/^1/, '')) || null,
        groupId: i.groupId,
        groupName: g.name,
        moduleNumber: g.moduleNumber ?? null,
        vehicleType: g.vehicleType,
        invitedAt: i.invitedAt.toISOString(),
      }
    })
}

export async function GET(request: NextRequest) {
  const courseOnly = request.nextUrl.searchParams.get('courseOnly') === 'true'
  // The students page polls with dbOnly=true every few seconds. That read
  // stays on the database. Omitting the flag still starts one background
  // roster sync for callers that ask for a fresh WhatsApp pass.
  const dbOnly = request.nextUrl.searchParams.get('dbOnly') === 'true'
  const state = getWhatsAppState()
  const truckPhones = await getTruckPhones()

  // Always try cached data first (instant response)
  try {
    const cachedMembers = await prisma.groupMember.findMany({
      include: {
        contact: true,
        group: true,
      },
    })

    if (cachedMembers.length > 0) {
      const participants: ParticipantWithGroup[] = cachedMembers
        .filter(m => {
          if (!m.group.name || m.group.name === 'Status Broadcast') return false
          // Course groups = car cohorts (have a module number) OR truck
          // students (truck-tagged group OR a truck registration). Keep both;
          // drop only the non-course groups when courseOnly is set.
          if (courseOnly && !m.group.moduleNumber && m.group.vehicleType !== 'truck' && !truckPhones.has(last10(m.phone))) return false
          return true
        })
        .map(m => ({
          id: m.contactId,
          phone: m.phone,
          name: m.contact.name,
          pushName: m.contact.pushName,
          groupId: m.groupId,
          groupName: m.group.name,
          moduleNumber: m.group.moduleNumber ?? null,
          vehicleType: truckPhones.has(last10(m.phone)) ? 'truck' : m.group.vehicleType,
          lastMessageDate: m.group.lastMessageDate?.toISOString() ?? null,
        }))

      // Background sync from WhatsApp (non-blocking — doesn't delay response).
      // A dbOnly poll must not start one of these on every tick.
      if (state.isConnected && !dbOnly) {
        syncFromWhatsApp(courseOnly).catch(() => {})
      }

      return NextResponse.json({
        participants,
        pendingInvites: withTruck(await pendingInvitesWithGroups(courseOnly), truckPhones),
        isConnected: state.isConnected,
        fromCache: true,
      })
    }
  } catch (error) {
    console.error('Cache read error:', error)
  }

  if (dbOnly) {
    return NextResponse.json({
      participants: [],
      pendingInvites: withTruck(await pendingInvitesWithGroups(courseOnly), truckPhones),
      isConnected: state.isConnected,
      fromCache: true,
    })
  }

  // No cached data — must fetch live from WhatsApp
  if (state.isConnected) {
    try {
      const participants = withTruck(await fetchLiveParticipants(courseOnly), truckPhones)
      return NextResponse.json({
        participants,
        pendingInvites: withTruck(await pendingInvitesWithGroups(courseOnly), truckPhones),
        isConnected: true,
        fromCache: false,
      })
    } catch (error) {
      console.error('Get all participants error:', error)
    }
  }

  // Final fallback: use attendance records
  try {
    const records = await prisma.attendanceRecord.findMany({
      select: {
        contactId: true,
        contact: { select: { id: true, phone: true, name: true, pushName: true } },
        attendanceSheet: {
          select: { group: { select: { id: true, name: true, moduleNumber: true, vehicleType: true, lastMessageDate: true } } }
        },
      },
      distinct: ['contactId'],
      orderBy: { date: 'desc' },
    })

    const participants: ParticipantWithGroup[] = withTruck(records.map(r => ({
      id: r.contact.id,
      phone: r.contact.phone,
      name: r.contact.name,
      pushName: r.contact.pushName,
      groupId: r.attendanceSheet.group.id,
      groupName: r.attendanceSheet.group.name,
      moduleNumber: r.attendanceSheet.group.moduleNumber ?? null,
      vehicleType: r.attendanceSheet.group.vehicleType,
      lastMessageDate: r.attendanceSheet.group.lastMessageDate?.toISOString() ?? null,
    })), truckPhones)

    return NextResponse.json({ participants, isConnected: false })
  } catch (error) {
    console.error('DB fallback participants error:', error)
    return NextResponse.json({ participants: [], isConnected: state.isConnected })
  }
}

// Background sync — fetches live data from WhatsApp and updates SQLite
async function syncFromWhatsApp(courseOnly: boolean) {
  // For the Students page, the DB already tells us which groups are active
  // course groups. Do not sweep message history across every old WhatsApp
  // group merely to rediscover module numbers; that made a roster refresh
  // take minutes and can trip broken fetchMessages internals in WA Web.
  const tracked = await prisma.group.findMany({
    where: courseOnly
      ? {
          archivedAt: null,
          OR: [{ moduleNumber: { not: null } }, { vehicleType: 'truck' }],
        }
      : undefined,
  })
  const groups = courseOnly
    ? tracked.map(group => ({
        id: group.id,
        name: group.name,
        participantCount: group.participantCount,
        moduleNumber: group.moduleNumber,
        lastMessageDate: group.lastMessageDate,
        lastMessagePreview: group.lastMessagePreview,
      }))
    : await getGroupsWithDetails()
  const trackedForTypes = courseOnly
    ? tracked
    : await prisma.group.findMany({ where: { id: { in: groups.map(g => g.id) } } })
  const vehicleByGroup = new Map(trackedForTypes.map(group => [group.id, group.vehicleType]))

  const validGroups = courseOnly
    ? groups.filter(g => g.name && g.name !== 'Status Broadcast' && (g.moduleNumber || vehicleByGroup.get(g.id) === 'truck'))
    : groups.filter(g => g.name && g.name !== 'Status Broadcast')

  const BATCH_SIZE = 5
  for (let i = 0; i < validGroups.length; i += BATCH_SIZE) {
    const batch = validGroups.slice(i, i + BATCH_SIZE)

    await Promise.allSettled(
      batch.map(async (group) => {
        const participants = await getGroupParticipants(group.id)
        await syncGroupMembers(group.id, participants).catch(() => {})
      })
    )
  }

  // Persist module numbers
  for (const group of validGroups) {
    if (group.moduleNumber) {
      prisma.group.update({
        where: { id: group.id },
        data: {
          moduleNumber: group.moduleNumber,
          lastMessageDate: group.lastMessageDate ?? undefined,
          lastMessagePreview: group.lastMessagePreview ?? undefined,
        }
      }).catch(() => {})
    }
  }
}

// Fetch live participants (used only when no cache exists)
async function fetchLiveParticipants(courseOnly: boolean): Promise<ParticipantWithGroup[]> {
  const tracked = await prisma.group.findMany({
    where: courseOnly
      ? {
          archivedAt: null,
          OR: [{ moduleNumber: { not: null } }, { vehicleType: 'truck' }],
        }
      : undefined,
  })
  const groups = courseOnly
    ? tracked.map(group => ({
        id: group.id,
        name: group.name,
        participantCount: group.participantCount,
        moduleNumber: group.moduleNumber,
        lastMessageDate: group.lastMessageDate,
        lastMessagePreview: group.lastMessagePreview,
      }))
    : await getGroupsWithDetails()
  const trackedForTypes = courseOnly
    ? tracked
    : await prisma.group.findMany({ where: { id: { in: groups.map(g => g.id) } } })
  const vehicleByGroup = new Map(trackedForTypes.map(group => [group.id, group.vehicleType]))

  const validGroups = courseOnly
    ? groups.filter(g => g.name && g.name !== 'Status Broadcast' && (g.moduleNumber || vehicleByGroup.get(g.id) === 'truck'))
    : groups.filter(g => g.name && g.name !== 'Status Broadcast')

  const BATCH_SIZE = 5
  const allParticipants: ParticipantWithGroup[] = []

  for (let i = 0; i < validGroups.length; i += BATCH_SIZE) {
    const batch = validGroups.slice(i, i + BATCH_SIZE)

    const batchResults = await Promise.allSettled(
      batch.map(async (group) => {
        const participants = await getGroupParticipants(group.id)
        syncGroupMembers(group.id, participants).catch(() => {})

        return participants.map(p => ({
          id: p.id,
          phone: p.phone,
          name: p.name || null,
          pushName: p.pushName || null,
          groupId: group.id,
          groupName: group.name!,
          moduleNumber: group.moduleNumber || null,
          // Live WhatsApp data carries no vehicleType (DB-only field); the
          // cached path fills it in correctly on the next sync.
          vehicleType: vehicleByGroup.get(group.id) || 'car',
          lastMessageDate: group.lastMessageDate ? group.lastMessageDate.toISOString() : null
        }))
      })
    )

    for (const result of batchResults) {
      if (result.status === 'fulfilled') {
        allParticipants.push(...result.value)
      }
    }
  }

  // Persist module numbers
  for (const group of validGroups) {
    if (group.moduleNumber) {
      prisma.group.update({
        where: { id: group.id },
        data: {
          moduleNumber: group.moduleNumber,
          lastMessageDate: group.lastMessageDate ?? undefined,
          lastMessagePreview: group.lastMessagePreview ?? undefined,
        }
      }).catch(() => {})
    }
  }

  return allParticipants
}
